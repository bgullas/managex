/* ManAgeX lock controller for an ESP32 with one relay.

   NOT YET RUN ON HARDWARE. It follows the same steps as tools/lock-sim.js, which is tested
   against the server. Check the pin numbers and the network section against your board.

   What it does
     1. Joins the network and asks the ManAgeX server for orders (the request waits up to
        25 seconds on the server, so the lock reacts within about a second).
     2. On "unlock" it energises the relay for a fixed time, then releases it.
     3. It tells the server the relay fired, so the office sees a confirmed release.
     4. It reports "door forced" and "door held open" from the door contact.

   Safety rules built in
     - The pulse length is fixed HERE (PULSE_MS). The server cannot hold the door open.
     - The relay is released by a separate task, not by the network code, so a hung
       request cannot leave it energised.
     - With no network it does nothing: no cached or late unlocks. The server also throws
       away orders older than 30 seconds.
     - Wire the exit button and the fire-alarm release in the lock's power circuit, not
       through this board. They must work with this board unplugged.

   Wiring for a magnetic lock (fail-safe: power off = door free)
     Lock supply (+) → relay COM, relay NC → lock (+). Energising the relay breaks the
     circuit and frees the door. If your relay board is active-low, set RELAY_ON to LOW.

   Libraries: ESP32 Arduino core (WiFi, WiFiClientSecure, HTTPClient), ArduinoJson 7. */
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>

// ── set these ────────────────────────────────────────────────────────────────
const char* WIFI_SSID   = "site-network";
const char* WIFI_PASS   = "change-me";
const char* SERVER      = "https://your-managex-server";   // no trailing slash
const char* DEVICE_KEY  = "mxd_paste-the-lock-controller-key";
// Paste the PEM of the certificate authority that signed the server's certificate.
// Leaving this empty makes the board refuse to connect: it must not trust any server.
const char* ROOT_CA     = "";

const int RELAY_PIN     = 26;
const int RELAY_ON      = HIGH;          // LOW for active-low relay boards
const int DOOR_PIN      = 27;            // door contact to GND; closed door = LOW
const unsigned long PULSE_MS     = 5000; // how long the door is released
const unsigned long HELD_OPEN_MS = 60000;
// ─────────────────────────────────────────────────────────────────────────────

WiFiClientSecure tls;        // orders (loop)
WiFiClientSecure tlsEvents;  // door contact reports (doorTask)
volatile unsigned long relayOffAt = 0;    // 0 = relay idle
volatile unsigned long allowedUntil = 0;  // 0 = nobody has been let in

void relay(bool on) { digitalWrite(RELAY_PIN, on ? RELAY_ON : !RELAY_ON); }

bool request(WiFiClientSecure& client, const char* method, const String& path, const String& body, String* out, int timeoutMs) {
  HTTPClient http;
  if (!http.begin(client, String(SERVER) + "/api/door/v1" + path)) return false;
  http.setTimeout(timeoutMs);
  http.addHeader("Authorization", String("Bearer ") + DEVICE_KEY);
  if (body.length()) http.addHeader("Content-Type", "application/json");
  int code = http.sendRequest(method, body);
  if (out && code == 200) *out = http.getString();
  http.end();
  return code == 200;
}

/* Runs on its own, so the relay is released on time and the door contact is watched even
   while loop() is waiting on the server. */
void doorTask(void*) {
  unsigned long openedAt = 0;
  bool reportedForced = false, reportedHeld = false;
  for (;;) {
    unsigned long now = millis();
    if (relayOffAt && (long)(now - relayOffAt) >= 0) { relay(false); relayOffAt = 0; }
    bool open = digitalRead(DOOR_PIN) == HIGH;
    if (!open) {
      openedAt = 0; reportedForced = reportedHeld = false;
      if (allowedUntil && (long)(now - allowedUntil) >= 0) allowedUntil = 0;
    } else {
      if (!openedAt) openedAt = now;
      const char* type = nullptr;
      if (!reportedForced && allowedUntil == 0) { reportedForced = true; type = "door_forced"; }
      else if (!reportedHeld && now - openedAt > HELD_OPEN_MS) { reportedHeld = true; type = "door_held_open"; }
      if (type && WiFi.status() == WL_CONNECTED) request(tlsEvents, "POST", "/events", String("{\"type\":\"") + type + "\"}", nullptr, 8000);
    }
    vTaskDelay(pdMS_TO_TICKS(50));
  }
}

void setup() {
  pinMode(RELAY_PIN, OUTPUT); relay(false);
  pinMode(DOOR_PIN, INPUT_PULLUP);
  Serial.begin(115200);
  if (!strlen(ROOT_CA)) { Serial.println("ROOT_CA is empty: refusing to start."); while (true) delay(1000); }
  tls.setCACert(ROOT_CA); tlsEvents.setCACert(ROOT_CA);
  WiFi.mode(WIFI_STA); WiFi.setAutoReconnect(true); WiFi.begin(WIFI_SSID, WIFI_PASS);
  xTaskCreate(doorTask, "door", 8192, nullptr, 2, nullptr);
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) { delay(500); return; }
  String reply;
  // The server holds this request for up to 25 seconds and answers the moment an order arrives.
  if (!request(tls, "GET", "/commands", "", &reply, 35000)) { delay(3000); return; }
  JsonDocument doc;
  if (deserializeJson(doc, reply)) { delay(1000); return; }
  for (JsonObject c : doc["commands"].as<JsonArray>()) {
    if (strcmp(c["action"] | "", "unlock") != 0) continue;
    unsigned long now = millis();
    allowedUntil = (now + PULSE_MS + 15000) | 1;   // time to walk through before "forced" applies
    relayOffAt = (now + PULSE_MS) | 1;
    relay(true);
    request(tls, "POST", String("/commands/") + (long)c["id"] + "/done", "{\"result\":\"opened\"}", nullptr, 8000);
  }
}
