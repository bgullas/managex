# Door stations: face entry, visitor calls and the lock

A door station is two things fitted at an entrance:

1. **A face-recognition terminal** with a relay wired to the magnetic lock. It matches faces by itself and switches the lock by itself, so residents still get in when the internet is down.
2. **A tablet** showing the ManAgeX door page (`/door.html`), where a visitor dials a unit.

ManAgeX is the register of who may enter and the switchboard for calls. It never does the face matching.

## What is built, and what stands in for hardware

| Part | State |
|---|---|
| Resident sends a face photo with consent; office approves, rejects or removes; resident can withdraw and the photo is deleted | Built |
| The approved list and removals offered to the door unit | Built (`GET /api/door/v1/faces`) |
| Door unit reports entries, unknown faces and forced doors into the gate log | Built (`POST /api/door/v1/events`) |
| Visitor dials a unit; the resident's app rings; live video and two-way audio; "Open door" | Built. Tested between two browser tabs; not yet on a real tablet and phone |
| The lock itself | Stand-in: the door page shows "Door unlocked". A real unit switches its relay when it collects the command |
| The face terminal | Stand-in: a demonstration button on the door page. The real terminal has to be connected (see below) |
| Ringing when the resident's app is closed | **Not built.** Needs push notifications in the native apps (Apple and Google developer accounts) |
| Calls across mobile networks and strict Wi-Fi | **Needs a relay (TURN) server.** Only a public address-discovery (STUN) server is configured, which is enough on ordinary home and office networks |

## Connecting a real face terminal

Terminals differ in how they take a list of faces. Three common shapes, in order of preference:

1. **The terminal calls out to a server** (often called "push" or "cloud" mode). Point it at a small bridge program that speaks the terminal's protocol on one side and the ManAgeX API below on the other.
2. **The terminal has a local API** (for example Hikvision ISAPI or a vendor SDK). Run the bridge on a small computer on the same network as the terminal; it collects the list from ManAgeX every minute and writes it into the terminal.
3. **The terminal runs Android and accepts an app.** The bridge can be an app on the terminal itself.

The bridge is not written yet, because it depends on the model chosen. Everything it needs is below.

When choosing a terminal, check for: face import by photo over an API, anti-spoofing ("liveness") against a held-up photo or phone screen, a relay output rated for the lock, a door sensor input, an exit button input, outdoor rating (IP65 or better) for an outdoor gate, and working offline.

## API for the door unit

Every request carries the station's key: `Authorization: Bearer mxd_…`. The key is shown once when the station is added under Operations → Door Stations. Removing the station cancels the key.

### `GET /api/door/v1/hello`
Who this station is, and the units it serves (unit numbers and building only, no names).

### `GET /api/door/v1/faces`
```json
{ "faces": [
  { "id": "fc-3a9c…", "unit": "#02-14", "name": "Rajesh Kumar", "status": "active",  "photo": "data:image/jpeg;base64,…", "changedAt": "2026-12-25T08:00:00Z" },
  { "id": "fc-77b1…", "unit": "#07-08", "name": "Noor Fadhilah", "status": "removed", "photo": null, "changedAt": "2026-12-26T02:10:00Z" }
] }
```
Add or update every `active` face; delete every `removed` one. Photos are JPEG, at most 640 pixels on the long side. Collect at least once a minute.

### `POST /api/door/v1/events`
```json
{ "type": "face_match", "faceId": "fc-3a9c…" }
```
Types: `face_match` (answer says `known: true` or `false`), `unknown_face`, `door_forced`, `door_held_open`. Each becomes a line in the property's gate log. The terminal has already decided whether to open; this is the record.

### `GET /api/door/v1/commands`
Waits up to 25 seconds and answers as soon as someone asks for the door to be opened:
```json
{ "commands": [ { "id": 41, "action": "unlock", "seconds": 5, "requestedBy": "rajesh (#02-14)" } ] }
```
Call it again straight away. A command is handed out once, and one older than 30 seconds is dropped, so a door never opens late. Add `?wait=0` to get an immediate answer.

### Calls (used by the door page; a bridge does not need these)
- `POST /api/door/v1/calls` with `{ "unit": "#02-14" }` starts ringing and returns the call's `id` and a `token`.
- `GET /api/door/v1/calls/{id}/stream?t={token}` is an event stream: `call.answered`, `call.signal`, `call.unlock`, `call.ended`.
- `POST /api/door/v1/calls/{id}/signal` and `/end`.

A call rings for 45 seconds and is cut off after 5 minutes.

### `POST /api/door/v1/commands/{id}/done`
Body `{"result":"opened"}` or `{"result":"failed"}`. Sent by the device that collected an order, after its relay has fired. The office page then shows when the lock last confirmed a release; a `failed` result is written to the gate log. Each order can be confirmed once, and only by the device that took it.

## Tablet station with a separate lock controller
A rugged Android tablet has no relay, and a relay on the outside of the building can be reached by anyone who pulls the tablet off the wall. So the lock is switched by a small controller inside the building.

1. In Door Stations, add a **lock controller**. It gets its own key.
2. Add the **station** (the tablet) and choose that controller under "Lock switched by".
3. Open the tablet's address on the tablet; put the controller's key and the server address into the controller.

From then on every release for that station (a resident during a call, or the office) goes to the controller as `unlock`. The tablet receives `notice` instead and only shows "Door unlocked". Removing the controller hands the lock back to the station.

A lock controller's key is limited: it can call `hello`, collect and confirm orders, and report `door_forced` and `door_held_open`. It is refused the unit list, the faces and calls.

- `firmware/lock-controller/lock-controller.ino`: ESP32 sketch (Wi-Fi, one relay, one door contact). **Not yet run on hardware.** For an Ethernet board, replace the Wi-Fi lines in `setup()` with the board's `ETH.begin(...)`.
- `tools/lock-sim.js`: the same steps in Node, for testing before the board exists: `node tools/lock-sim.js <server address> <key>`.

The controller fixes the release time itself (5 seconds), releases the relay from a separate task so a stuck request cannot hold the door open, and does nothing while offline. The exit button and the fire-alarm release must be wired in the lock's power circuit, independent of the controller.

## Rules the server enforces

- Nothing reaches the door until the office approves the photo.
- A photo is sent only with the resident's own consent, from their own sign-in, and only as a JPEG under 300 KB.
- Withdrawing consent, rejecting, removing, or switching off the resident's sign-in deletes the photo on the server and marks it `removed` for the door.
- Face photos are kept in their own table. They go to the office's approval screen, the resident they belong to, and the door unit. Security sign-ins do not see them.
- Only a resident of the dialled unit can answer a call, and only the one who answered can open the door, and only while the call is on.
- Every entry, refusal and remote release is written to the gate log with who did it.

## Before using this at a real door

- Face photos are personal data of a sensitive kind. Tell residents how they are used and kept, offer a non-face way in (card, PIN or app), and agree a retention rule for people who move out.
- A magnetic lock must release on fire alarm and on power loss, and needs an exit button and break-glass inside. That is wiring and regulation, not software.
- Calls in progress are held in the server's memory, which assumes one running copy of the server.
