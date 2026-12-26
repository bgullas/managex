# ManAgeX — Feature Reference

This is the single reference for **what exists in this project right now**, organized by area, with an explicit call-out of what's genuinely real vs. what's simulated for demo purposes. Architecture/production roadmap lives in [`architecture.md`](architecture.md); this doc is the feature inventory.

Live demo: **https://bgullas.github.io/managex/** (MA portal) and **https://bgullas.github.io/managex/resident-app.html** (resident app).

---

## 0. Two ways the app runs

| | Static demo (GitHub Pages) | ManAgeX server (`server/app.js`) |
|---|---|---|
| Data | Each browser's own storage | PostgreSQL, one versioned document per property, shared by everyone signed in to it |
| Sign-in | None; a free "Viewing as" switch | Real accounts, created level by level (see the access map below). New sign-ins get a one-time password |
| Who sees what | Everything | Decided on the server (`filterStateFor` and `mergeStateFrom`) |
| Dates | Fixed at 24 Jun 2025 | Today (Singapore) |
| PayNow sandbox | Netlify functions | Same server, behind the sign-in; a paid sandbox payment is written to the property's records by the server |

The same HTML files serve both. `assets/boot.js` is an empty stub on the static demo; the server answers that address with the signed-in person's data, and `assets/app-state.js` switches to server mode when it is present. Run locally with `node server/dev.js`. `npm test` runs the end-to-end server check and `node server/test-strata.js` checks the strata sums against hand-worked figures.

Known limits of the server version: a save sends the whole property document, so two people changing the same property within seconds can get a "please do it again" message; uploaded files still sit inside that document; menu groups switched off by BluGraph are hidden in the menu, not blocked on the server.

### Access map: who can do what

| | BluGraph (super admin) | Managing agent admin | Property manager | Security | Resident (phone app) |
|---|---|---|---|---|---|
| **Created by** | First start of the server | BluGraph | Managing agent admin | Property manager | Property manager |
| **Scope** | Whole platform | One managing agent company and all its properties | One property | One property | One unit |
| Add or suspend managing agents; switch menu groups on or off per agent | Yes | – | – | – | – |
| Company name, contact, logo | – | Yes | – | – | – |
| Add properties; create property managers | – | Yes | – | – | – |
| Portfolio view (past-due contributions, defects, approvals, statutory duties, contracts, per property) | All agents | Own properties | – | – | – |
| Open a property's office screens | – | Any of own | Own | Limited (below) | – |
| Units, owners, tenants, vehicles, approvals | – | Yes | Yes | Read units and vehicles | Own unit only |
| Visitors, access log, parcels | – | Yes | Yes | Read and record | Own guests and parcels |
| Facilities and bookings | – | Yes | Yes | Read | Book for own unit; other units' bookings show as taken |
| Defects, renovation requests, feedback | – | Yes | Decide | Sees approved works | Submit and follow own; cannot approve |
| Strata ledger: rates, share values, raise contributions, receipts, fund spending | – | Yes | Yes | – | Own invoices and receipts |
| Arrears: reminders, letter of demand, charge interest | – | Yes | Yes | – | – |
| AGM / EGM: call, motions, notice, attendance, paper votes, close | – | Yes | Yes | – | See meetings; vote for own unit while voting is open and contributions are paid |
| Statutory calendar and building profile | – | Yes | Yes | – | – |
| Bank matching, GIRO list, deposits and refunds | – | Yes | Yes | – | Own deposits |
| Towers and blocks | – | Yes | Yes | Sees them | Sees own |
| Door stations: add, remove, release a door, approve face photos | – | Yes | Yes | Sees stations, not photos | Send or withdraw own face photo; answer calls for own unit and open the door during the call |
| Moving in and out | – | Yes | Decide, record, print permit | Sees approved moves | Ask and follow own |
| Facilities: add, edit, close for maintenance, reopen | – | Yes | Yes | Sees status | Sees status and closure dates; cannot book a closed day |
| Budget, audit pack, InvoiceNow files | – | Yes | Yes | – | – |
| Planned maintenance and response-time targets | – | Yes | Yes | – | – |
| Incident reports and guard rounds | – | Yes | Yes; sets the round's points | Record | – |
| Personal-data settings | – | Yes | Yes | Follows them | – |
| Sign-ins and account changes list | Whole platform | Own company | Own property | – | – |
| Vendors, contracts, quotations, council, minutes, documents, announcements | – | Yes | Yes | Announcements | Announcements and documents |
| PayNow sandbox | – | Raise a QR for any unit | Raise a QR for any unit | – | Pay own unit only |
| Create sign-ins | Managing agent admins | Property managers (and below, in own properties) | Residents and security | – | – |
| Give a new password or switch off a sign-in | Anyone below | Anyone in own properties | Own residents and security | – | – |

## 0b. Strata ledger, arrears, meetings and statutory calendar

The sums and rules are in `assets/strata-core.js`, shared by the portal, the resident app and the server. Screens are in `assets/strata.js`.

- **Strata ledger** (Finance → Strata Ledger): each unit has a share value. A quarter's contribution is share value × monthly rate × 3 for the management fund and for the sinking fund, plus GST if the corporation is registered. "Raise contributions" invoices every unit once per quarter. A payment goes against the oldest unpaid invoice first; overpayment is kept as credit. Fund balances are the opening balance, plus each receipt split in the proportion it was invoiced, less what was paid out. GST collected sits outside both funds. Invoices print.
- **Arrears** (Finance → Arrears): unpaid contributions by age (1 to 30, 31 to 60, 61 to 90, over 90 days), simple interest accrued, and the next step for each unit (first reminder, second reminder, letter of demand), each printed and logged.
- **AGM / EGM** (Governance → AGM / EGM): notice deadline (14 days, or 21 with a special resolution), printable notice with proxy form and voter list, attendance in person or by proxy with the proxy limit (2% of lots or 2), quorum at 30% of share value, and each motion counted by share value (ordinary: more for than against; special: at least 75% of votes cast). A unit with contributions unpaid 3 days before the meeting is left out automatically. Residents vote from the phone. Closing an AGM resets the 15-month AGM countdown.
- **Statutory calendar** (Governance → Statutory Calendar): recurring duties with last-done and next-due dates and overdue / due-soon status. "Suggest duties" builds a starting list from the building profile (height, age, lifts, pool, fire system, EV chargers). Marking one done moves its next date on by its cycle. The suggested cycles are a starting point to confirm with each authority.
- **Bank matching** (Finance → Bank Matching): reads a bank statement CSV, keeps the money coming in, and suggests the unit for each line from an invoice number or unit number in the description, or from an amount equal to exactly one unit's unpaid balance. A line that fits two units is never guessed. Nothing posts until confirmed; unrecognised money is held and can be posted to a unit later. The same file read twice posts nothing. Also lists what to collect from units paying by GIRO, as a CSV.
- **Deposits** (Finance → Deposits): renovation, facility, moving and other refundable deposits; which bookings and approved works still need one collected; refund in full or with an amount kept and the reason; printable settlement. Residents see their own under My account.
- **Events**: added on the Announcements page, shown on the residents' notice board.
- **Security desk** (on the Security Dashboard): incident reports with close-out and print; guard rounds where each point is ticked with the time, and a missed point needs a note. Security staff can record both; the manager sets the points.
- **Personal data** (Settings): how many days visitor passes and gate log lines are kept (the server removes older ones daily), and a switch for taking an identity number from walk-in visitors, which needs a stated reason and keeps only the last 4 characters. A list of sign-ins and account changes is shown to the level accountable for them (`GET /api/audit`).
- **Planned maintenance** (Operations → Planned Maintenance): recurring jobs per asset with next-due dates; a job can raise a work order. Response-time targets by priority are set here, and each work order shows the time left or how far over it is.
- **Towers and blocks** (Settings → Towers and blocks): the property manager lists each building and says whether it is a tower or a block; one estate can have both. A unit is added to a building under Owners & Tenants → Add unit (with its share value). With more than one building the building name goes in front of the unit number, for example "Blk 511 #01-80", because unit numbers repeat across buildings. Notices can be addressed to everyone, one building or one unit, and the server sends a resident only the notices meant for them.
- **Moving in and out** (Operations → Move In / Out): a resident asks from the phone (date, morning or afternoon, mover, lorry plate, contact); the property manager approves or rejects with a reason, or records a move directly; a warning shows when two approved moves in the same building share a time. Approved moves for the next 14 days appear on the Security Dashboard. A permit prints. A moving deposit, if set, shows under Deposits as still to collect.
- **Door stations** (Operations → Door Stations, server only): a face-recognition terminal plus a tablet at an entrance. Residents send a face photo with consent from the phone (Face access); the office approves; the door unit collects the approved list and opens the magnetic lock by itself. Visitors dial a unit on the tablet's page (`/door.html`) and the resident's app rings with live video, two-way audio and an "Open door" button. The office can release a door remotely. The face terminal and the lock are stood in for by the door page until a real unit is connected. Full detail and the device API: [`door-station.md`](door-station.md).
- **Lock controllers**: where the station is a tablet, a separate controller inside the building switches the magnetic lock. Releases are sent to the controller, the tablet only shows that the door is open, and the controller confirms each release so the office sees when the lock last opened. The office is warned if a release is sent while the lock is not connected. ESP32 sketch in `firmware/lock-controller/` (not yet run on hardware) and a simulator in `tools/lock-sim.js`.
- **Deliveries** (Operations → Deliveries): the page formerly called Parcels.
- **Resident app: guests and household**: a resident can cancel a guest or vehicle pass, which stops it at once and takes it off security's list. Under Profile, "Add resident / sub-tenant" sends a person (name, relationship, mobile) to the office; it appears under Owners & Tenants → Pending, and approving it adds the person to the unit's resident count.
- **Facilities** (Operations → Facilities → Manage facilities): the property manager (or the managing agent admin) adds and edits facilities: name, category, capacity, booking rules, most bookings per unit a month, and whether it is in use. "Close for maintenance" takes a from date, an optional until date and a reason, and can cancel bookings inside the closure, post a notice to residents, raise a work order, and add the job to Planned Maintenance as a recurring item. A closed facility cannot be booked on those days from either app, and the server refuses a resident's booking for a closed day. "Reopen" ends a closure early; a future closure can be cancelled. A facility's deposit amount is set under Finance → Deposits.
- **Budget** (Finance → Budget): the year's budget by fund and category, against what has been paid out, with over-budget lines and spending outside the budget flagged. Shows the monthly rate per share value that would raise the budget. The month the financial year starts in is set here. Payments out of the funds now carry a budget category.
- **Audit pack** (Finance → Audit Pack): for a financial year, each fund's opening balance, contributions invoiced, money received, payments by category and closing balance; contributions unpaid and deposits held at the year end; GST invoiced and collected. Prints as one document or downloads as a zip of seven CSV schedules. Cash basis; working papers, not audited accounts.
- **InvoiceNow** (Finance → InvoiceNow): writes each contribution invoice as a Peppol PINT SG file (UBL 2.1, specification `urn:peppol:pint:billing-1@sg-1`, tax code SR or NG), singly or a quarter at a time as a zip. It does not send them: sending needs an IMDA-accredited access point provider, which also validates each file. The files are checked here only for being well-formed XML with the right totals.
- **Portfolio at a glance** (managing agent and BluGraph dashboards, server only): one row per property from `GET /api/portfolio`.
- **Phone apps**: the resident app installs from the browser on iPhone and Android, and `mobile/` holds native wrappers for both (see `mobile/README.md`).
- **Resident app additions**: notice board (announcements, events and documents), my applications (sent / approved / not approved), meetings and voting, and "My account" with contribution invoices; Pay now collects the unpaid balance.

These are working aids built from BCA's strata management guides. The proxy form and notice are drafts to check against the prescribed forms, and the rules should be confirmed against the Act before relying on them for a real meeting.

## 1. Platform hierarchy (BluGraph → MA company → Property)

Simulated entirely client-side in `assets/app-state.js` (`platform` object) — **no real authentication or data isolation between browsers**, by deliberate agreement, since this stays a static GitHub Pages demo. A role switcher in the sidebar (`#role-switcher`, calls `switchRole()`) flips between three shells:

| Role | What it shows | Key functions (`index.html`) |
|------|----------------|-------------------------------|
| **BluGraph (Super Admin)** | Platform-wide KPIs (MA companies, total properties, total units, active MAs); a card per MA company with module-enabled badges (Residents/Operations/Governance/Finance) that are actually toggleable; drill-down into each MA's property list | `renderBluegraphDashboard()`, `toggleMaModule(maId, module)`, `viewMaCompanyProperties(maId)` |
| **MA Company** (e.g. Frontline) | Editable company name/contact email, logo upload (FileReader → dataURL, same pattern as the PayNow QR upload), default module toggles for properties under this MA, property list table | `renderMaCompanyDashboard()`, `handleMaLogoUpload()`, `saveMaCompanyDetails()` |
| **Property MA Office** | The full operational app below (everything in sections 2–7) | unchanged — this is "today's app" |

**Seed data**: 3 MA companies (Frontline Property Management, Harbourfront Estate Management, Greenview Facilities Pte Ltd), 5 properties total. **Only Riviera Gardens has full operational data** — the other 4 properties (Marina Breeze Residences, Orchard Heights, etc.) are shallow stubs (name/address/units/status only) used to populate the BluGraph/MA-level lists. Switching the property selector to one of them shows a toast and stays on Riviera Gardens — full per-property data partitioning was explicitly out of scope for this pass.

---

## 2. MA Portal (`index.html`) — full page list

| Page (NAV id) | What it does |
|---|---|
| `dashboard` | KPIs, live access event feed, pending approvals, fee collection summary, facility occupancy, **upcoming contract renewals widget** |
| `tenants` | Unit/owner/tenant registry, sub-tenant relationships, approve/reject pending registrations, Excel import simulation |
| `vehicles` | Vehicle registry, ANPR approval workflow |
| `access` | Guest management, walk-in registration desk, ANPR vehicle passes, filterable access log |
| `security` | **New.** Read-only security staff dashboard: today's visitors, scheduled contractors, approved renovation works on-site |
| `facilities` | Booking calendar (day/week/month), occupancy analytics, facility registry with per-unit slot limits |
| `maintenance` | Repair/work-order ticketing (kanban-style: Open / In progress / Resolved) |
| `renovations` | **New.** Resident renovation requests — approve/reject, print, feeds the Security page once approved |
| `announcements` | MA-posted notices board, targetable by tower/unit |
| `documents` | Document repository (by-laws, insurance certs, etc.) |
| `polls` | AGM e-voting / activity polls — see §4 |
| `parcels` | Parcel/delivery logging and collection tracking |
| `vendors` | Vendor/contractor registry with **contract value, renewal terms, uploaded contract doc, renewal history, print** |
| `feedback` | **New.** Resident feedback/complaints review queue |
| `governance` | **New.** Glanceable compliance overview — AGM deadline countdown, contracts renewing soon, minutes display-window status, open polls |
| `minutes` | **New.** Meeting minutes register with BMSMA Sch. 2 14-day mandatory display tracking |
| `quotations` | **New.** Quotation/tender tracker per work item, with a non-blocking "consider more quotes" nudge above $3,000 with <3 quotes |
| `council` | **New.** Council members registry, validates Chairman/Secretary/Treasurer office-bearers are filled |
| `fees` | 12-month fee calendar per unit, collection reports |
| `payments` | PayNow QR (generated or MA-uploaded image), payment history, **sandbox dynamic-QR generation** (§5) |
| `reports` | Generated reports (collection, access, utilisation, etc.) with CSV export |
| `settings` | PayNow QR setup (generate vs. upload), demo data reset |

## 3. Resident App (`resident-app.html`) — full screen list

| Screen (`view-` id) | What it does |
|---|---|
| `home` | Fee status hero, active guest passes, recent activity, latest announcement |
| `guests` | Invite guests (real QR generation), vehicle/ANPR pass |
| `payment` | Pay management fee via PayNow (sandbox dynamic QR with live/polled status, falls back to client-generated QR if sandbox backend is offline) |
| `book` | Facility booking with conflict checking |
| `vehicles` | Registered vehicles, add vehicle (2-vehicle cap enforced) |
| `profile` | Household residents, sub-tenants |
| `renovation` | **New.** Submit a renovation request (work description, contractor, dates, document upload) → MA approval queue |
| `feedback` | **New.** Submit feedback/complaint (category, message) |
| `services` | **New.** Static directory — MA office hours, emergency contacts, essential contractors |
| `updates` | **New.** Live weather from `api.data.gov.sg` (real public API call, see §6) + illustrative municipal announcements (clearly labeled) |

---

## 4. Governance module (BMSMA-aligned)

Built to reflect actual Singapore Building Maintenance and Strata Management Act (BMSMA) practice, not just generic "polls":

- **Meeting Minutes Register** — tracks the BMSMA Second Schedule requirement that minutes be displayed for ≥14 days; each record shows *Displaying* / *Display period complete* / *Not yet posted*.
- **Quotation/Tender Tracker** — logs multiple quotes per work item; shows an informational (never blocking) nudge to obtain more quotes when a work item is above a configurable threshold (default $3,000) with fewer than 3 quotes logged.
- **Council Members Registry** — flags if any of the BMSMA-relevant office-bearer roles (Chairman/Secretary/Treasurer) is unfilled.
- **AGM Compliance Tracker** — countdown to the 15-month statutory AGM deadline (BMSMA), with overdue/approaching/compliant status.
- **Polls** carry a `category` (AGM Resolution / Council Decision / Community Activity) and, for AGM Resolutions, a `resolutionType` (Ordinary >50% / Special ≥75%) with automatic pass/fail computed against real vote counts. The MA can record **proxy votes** on behalf of units that didn't vote electronically, shown separately from direct votes in the results breakdown.

## 5. PayNow sandbox payment backend

Full detail in [`architecture.md`](architecture.md#paynow-payment-integration--sandbox-implementation) — summary:

- **Real**: HMAC-SHA256 webhook signature verification (rejects forged calls with 401), idempotency on `transactionId`, strict intent/webhook separation (client can never set `paid` directly), the EMVCo SGQR payload (TLV + CRC16) built server-side.
- **Mocked**: there is no real bank — `mockBank.createDynamicQR()` invents the QR/reference locally, and a sandbox-only "simulate paying in my banking app" button stands in for an actual resident scan.
- **Deployed live** at `https://managex-paynow-sandbox.netlify.app` (Netlify Functions + Netlify Blobs) — the public GitHub Pages demo talks to this directly over HTTPS. A second copy runs locally (`server/index.js`, plain Node, full SSE) for local dev. Both share the same `shared/mockBank.js` logic so they can't drift apart. The frontend (`assets/paynow-sandbox.js`) auto-falls-back from SSE to polling when talking to the serverless deployment, and falls back further to a pure client-generated QR if the sandbox backend is unreachable at all.

## 6. Resident "Updates" — real public API integration

The Updates screen in `resident-app.html` makes a genuine `fetch()` to `https://api.data.gov.sg/v1/environment/2-hour-weather-forecast` (no API key required, public Singapore government endpoint) and renders the live forecast for Bishan. This is explicitly labeled "Live data from api.data.gov.sg — real public API, not simulated" in the UI. If the fetch fails (network/CORS/API changes), it falls back to a static placeholder rather than breaking the page. The municipal-announcements section below it is static/illustrative content, explicitly labeled "(Illustrative)" — not a real feed.

## 7. Renovation request workflow

1. Resident submits a request (`resident-app.html` → `view-renovation`) — work description, contractor name/contact, proposed dates, optional supporting document upload.
2. Lands in `renovationRequests` (MX state) with status `Pending review`, visible on the MA portal's `renovations` page.
3. MA approves or rejects (same visual pattern as the existing Owners & Tenants approval queue). Both the request and the approval outcome have a **Print** button.
4. Once approved, the work automatically appears in the **Security Dashboard**'s "Approved renovation works on-site" list — pending requests are never visible to security, only approved ones.

This full pipeline (submit → approve → appears in Security) has been manually tested end-to-end in a live browser session.

## 8. Print support

`MXUtil.printRecord(title, html)` in `assets/app-utils.js` opens an isolated, black-on-white print window (independent of the app's dark theme) and triggers `window.print()`. Wired to:
- Guest visitor pass
- Vendor contract record
- Council meeting minutes entry
- Quotation / work item record
- Renovation request (both the request and the approval outcome)

---

## What's real vs. simulated — quick reference

| Area | Real | Simulated |
|---|---|---|
| Multi-tenant hierarchy | Data model, role switcher, module toggles, drill-down | No real auth, no per-property data isolation (only Riviera Gardens has full data) |
| PayNow payments | HMAC verification, idempotency, SGQR payload construction, live Netlify deployment | The "bank" itself; the resident's "scan and pay" step (sandbox button stands in for it) |
| Governance / BMSMA features | Threshold math (resolution pass/fail), 14-day display-window calculation, AGM deadline countdown — all computed against real dates/data you enter | The underlying records are demo seed data, not connected to an actual MCST's real minutes/AGM history |
| Resident weather feed | Live `fetch()` to a real public Singapore government API | Municipal announcements card (clearly labeled illustrative) |
| Renovation/feedback workflows | Full submit → approve → downstream-visibility pipeline | No real document storage (files become local dataURLs, not uploaded anywhere) |
| Everything else (tenants, vehicles, facilities, fees, reports, etc.) | Full client-side CRUD against localStorage | Demo seed data; no server-side persistence or multi-device sync |

## Known limitations

- Single-browser, single-device data only (localStorage) — nothing syncs across devices/browsers.
- No real authentication anywhere — the role switcher and property selector are unguarded UI state.
- File uploads (contract docs, renovation supporting docs, logos) are stored as base64 dataURLs in localStorage, not uploaded to real storage — fine for a demo, will hit localStorage size limits with many/large files.
- Only one property (Riviera Gardens) has a fully populated operational dataset.
- `server/` (local PayNow sandbox) and the deployed Netlify Functions version must be kept in sync manually if `shared/mockBank.js` changes — they already share that file, so this is low-risk, just worth knowing.

## Where to look in code

| Concern | File(s) |
|---|---|
| Shared state/store | `assets/app-state.js` |
| Shared utilities (toast, QR, validators, print) | `assets/app-utils.js` |
| MA portal | `index.html` |
| Resident app | `resident-app.html` |
| PayNow sandbox client | `assets/paynow-sandbox.js` |
| PayNow sandbox backend (local dev) | `server/` |
| PayNow sandbox backend (deployed) | `netlify/functions/`, `netlify.toml` |
| Shared bank-sim/SGQR/HMAC/CORS logic | `shared/` |
| System design / production roadmap | `docs/architecture.md` |
| ANPR API spec | `docs/api-anpr.md` |
