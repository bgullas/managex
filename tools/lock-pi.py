#!/usr/bin/env python3
"""ManAgeX lock controller for a Raspberry Pi with a relay HAT.

Usage:  python3 lock-pi.py <server address> <key, or @file holding the key> [relay pins] [led pins]
        python3 lock-pi.py http://192.168.1.231:8790 mxd_xxx 10,9 17,27

It asks the server for orders, switches every listed relay on together for the
ordered time, switches them off and confirms. Pins are GPIO (BCM) numbers.
Relays are active-high; the LEDs are active-low and follow the relays.
Needs python3-gpiozero only.
"""
import json
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime

from gpiozero import LED, OutputDevice

MAX_SECONDS = 10      # never hold the lock released longer than this, whatever the order says

if len(sys.argv) < 3:
    sys.exit(__doc__)
SERVER = sys.argv[1].rstrip("/")
KEY = sys.argv[2]
if KEY.startswith("@"):          # @/path/to/file: read the key from a file, so it is not on the command line
    KEY = open(KEY[1:]).read().strip()
pins = lambda i, default: [int(p) for p in (sys.argv[i] if len(sys.argv) > i else default).split(",") if p]
relays = [OutputDevice(p, active_high=True, initial_value=False) for p in pins(3, "10,9")]
leds = [LED(p, active_high=False, initial_value=False) for p in pins(4, "17,27")]


def call(method, path, body=None, timeout=40):
    req = urllib.request.Request(SERVER + "/api/door/v1" + path, method=method,
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Authorization": "Bearer " + KEY, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return json.load(res)


def say(text):
    print(datetime.now().strftime("%H:%M:%S"), text, flush=True)


def pulse(seconds):
    try:
        for d in relays + leds:
            d.on()
        time.sleep(seconds)
    finally:
        for d in relays + leds:
            d.off()


def main():
    while True:
        try:
            hello = call("GET", "/hello")
            say(f'Connected as "{hello["device"]["name"]}" at {hello["property"]}. Waiting for orders.')
            while True:
                for c in call("GET", "/commands")["commands"]:
                    if c["action"] != "unlock":
                        continue
                    seconds = max(1, min(MAX_SECONDS, float(c.get("seconds", 5))))
                    say(f'RELAYS ON for {seconds:g}s (asked by {c.get("requestedBy")})')
                    result = "opened"
                    try:
                        pulse(seconds)
                    except Exception as e:      # a relay that could not be switched
                        say(f"Relay fault: {e}")
                        result = "failed"
                    say("RELAYS OFF")
                    try:
                        call("POST", f'/commands/{c["id"]}/done', {"result": result})
                    except urllib.error.HTTPError as e:
                        if e.code != 404:       # an older server has no confirmation step
                            raise
        except urllib.error.HTTPError as e:
            say(f"Server refused: {e.code}")
            if e.code in (401, 403):
                sys.exit("The key was not accepted. Check it in Door Stations.")
            time.sleep(5)
        except (urllib.error.URLError, OSError, ValueError) as e:
            say(f"No answer from the server ({e}); trying again.")
            time.sleep(5)


try:
    main()
except KeyboardInterrupt:
    pass
finally:
    for d in relays + leds:
        d.off()
