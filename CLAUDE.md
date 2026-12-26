# Cellar app – handover

A simple web app for managing the wine in Dad's wine room. Dad uses it on his iPhone (and sometimes an iPad) to take bottles out, move them between bins and see what to drink next. Eric looks after it remotely: he can fix data straight in the Google Sheet and change the code.

This file is the plan. Build to it, one phase at a time (see **Build phases**), and check with Eric before changing anything it decides.

---

## Who it's for, and the rules that follow from that

**Dad** is older and not technical. Every screen must pass these rules:

- **Big and plain.** Body text at least 20px, buttons at least 56px tall, high contrast, no tiny icons without a word next to them.
  - The Text size setting is per device. Standard (the default) and larger keep these rules. Eric asked for two smaller sizes (Smaller, Smallest) for other people's phones; never set them on Dad's.
- **One job per screen.** No hidden gestures (nothing that only works by swiping or long-pressing).
- **Say what happened.** After every change, show a plain sentence such as "Done – 1 bottle of Château Labégorce 2005 drunk. 5 left in bin D-3." Show a large **Undo** button with it.
- **Describe bins in words, not just codes.** For example, "D-3 – chest height, 4th bin along the left wall". The wording comes from the Bins tab: see **Describing a bin**.
- **Front page is the cellar only.** Reserves and en primeur ("En Barrique") wine is reachable but tucked away in a menu.
- **No QR codes** anywhere in the room. Eric decided against them.

**Eric** needs to:

- Fix anything remotely, in the Google Sheet or the code.
- See a history of every change.
- Get an automatic Excel backup.

---

## Architecture

```
iPhone / iPad  ──►  Static web app (HTML + JS, three.js for the 3D map)
                      hosted free on GitHub Pages, added to the Home Screen
                        │  fetch() JSON, with a secret key
                        ▼
                   Google Apps Script web app (the API)
                        │  reads/writes
                        ▼
                   Google Sheet (the database) ◄── Eric edits directly when needed
```

- **Database:** a Google Sheet made by importing `private/Cellar app – data.xlsx` (File → Import → Replace spreadsheet). Its tabs are described under **Data model**.
- **API:** an Apps Script project bound to that Sheet, deployed as a web app ("Execute as: me", "Who has access: Anyone"). It has two entry points:
  - `doGet(e)`, with `action=state`, returns everything the app needs in one go: wines, stock, bins, settings, and the last 50 log rows.
  - `doPost(e)` carries one action per call (see **Actions**). It returns the updated state, or at least the changed rows.
  - Every request must carry the secret key, which is compared with a Script Property `APP_KEY`. Reject the request if it's missing or wrong.
  - Wrap every write in `LockService.getScriptLock()` so two phones can't clash.
- **Front end:** plain HTML, CSS and JavaScript ES modules. **No build step and no framework**: Eric is new to coding, so keep it to files he can open and read.
  - Load three.js from a pinned CDN version.
  - Make it a PWA (manifest plus icons) so it opens full-screen from the Home Screen.
  - The layout must work on an iPhone (portrait) and an iPad (portrait or landscape). On an iPad, show the map and the bin contents side by side.
- **The key on the device:** the first time the app opens on a device, it asks for the key once and stores it in `localStorage`. Eric sets up Dad's phone. **The key is never written into the code.**
- **Caching:** keep the last state in `localStorage` so the app opens instantly. Refresh when the app opens, and with a big "Refresh" button. If a write fails because there's no connection, say so plainly and don't pretend it worked.

### Privacy – important

GitHub Pages is free only for **public** repositories, so anyone could read the code.

- Never commit the data workbook, the room drawing, or the key.
- Keep them in `private/` and add `private/` to `.gitignore` before the first commit.
- The room drawing includes a name and address.

---

## Data model (Google Sheet tabs)

The workbook already has these tabs and columns. Treat the column names as fixed; the app reads by header name, not by position.

**Wines**: one row per wine. Each vintage and each bottle size is its own wine.

- `wine_id`: W + the row number in the original spreadsheet, e.g. W096. Never reuse or renumber.
- `name`, `producer`, `vintage` (blank = non-vintage), `appellation`, `region`, `country`.
- `colour`: Red, White, Sweet or Fortified.
- `group`: Whites, Spain Portugal & rest, Bordeaux, Rhône, Sweet Madeira & tawny, Vintage port, or Magnums. This decides which part of the room a wine belongs in.
- `size_cl`, and `shape`: Bordeaux, Burgundy, Half, 50cl or Magnum. Shape decides how much bin space a bottle takes; see Settings.
- `drink_from`, `drink_to`: the family's own drinking window.
- `hj_code`: B, C or T, from Hugh Johnson's Pocket Wine Book 2026. Blank means HJ doesn't cover the wine. `hj_source` says which HJ entry it came from, and `hj_stars` is the producer's rating.
- `society_window`, `society_status`: The Wine Society's view, for reserves wines only.
- `supplier`, `price_paid`, `currency`, `price_covers_bottles`, `price_per_bottle_gbp`, `price_per_75cl_gbp`.
- `reserves_ref`: the Wine Society reference.
- `notes`, `check_note`, `original_name`, `original_comment`, `orig_row`: kept for traceability. Don't show them to Dad.

**Stock**: where the wine is. A wine split across two bins has two rows.

- `stock_id` (S0001…), `wine_id`.
- `location`: Cellar, Reserves, En Barrique or Check. Check means "status unknown, Eric to resolve".
- `bin`: for Cellar only.
- `qty`.
- `delivery_due`: for En Barrique, e.g. "Summer 2026".
- `updated`, `updated_by`, `note`.
- A row whose qty reaches 0 is deleted. The Log keeps the history.

**Bins**: the 51 numbered bins in the wine room, plus the pegs and trays on the right wall.

- `bin`, `wall` (Left, End or Right), `row` (1–6, top to floor), `col` (A–L, in walking order from the door).
- **Bin codes** are column letter, dash, row number: `D-3` is column D, row 3. See **Bin codes** below.
- `kind`: Half bin, Standard bin, Corner bin, Display panel, Display wedges, Peg column or Magnum trays (movable). (Only G-4 is a Double bin.)
- `I-Pegs` to `L-Pegs` and `Trays` have no row number. The app recognises them by `kind`, so keep that wording.
- `capacity_75cl`: how many standard Bordeaux bottles the bin holds.
- `height`: wording such as "Chest (≈1.35 m)".
- `spans`: G-2 covers G-2–H-3 and G-4 covers G-4–H-4.
- `default_group`: which group lives there.
- `note`.
- Capacities are estimates read off the Spiral Cellars drawing. Dad is testing real bins, so read them from this tab and never hard-code them.

**Log**: append-only.

- `log_id`, `timestamp`, `user` (Dad or Eric).
- `action`: drunk, gave_away, moved, arrived, sent_to_storage, added, adjusted, rated, undo or sheet_edit.
- `wine_id`, `qty`, `from_location`, `from_bin`, `to_location`, `to_bin`.
- `rating`: 1–5, optional. `note`: optional.
- `undone`: TRUE if this row was later undone.

**Settings**: key/value pairs.

- `eur_to_gbp`, `a_point_fraction`.
- `slot_Bordeaux` 1, `slot_Burgundy` 1.125, `slot_Half` 1, `slot_50cl` 1, `slot_Magnum` 2.
- `users`, `backup_folder`, `backup_keep`, `alert_email`, `suggestions_count`.

**README** and **Open checks** are for people, not the app.

---

## Rules the app applies

### Readiness (the B/C/T code)

Use `hj_code` when it's there. Otherwise calculate it from the drinking window, where *year* is the current year:

- `drink_from` > year → **T** (thin: not ready yet)
- year ≥ `drink_from` + (`drink_to` − `drink_from`) × `a_point_fraction` → **C** (coloured: à point)
- otherwise → **B** (bold: drinking now)
- no dates → blank

Show it to Dad as words, not letters: "Not ready yet", "Drinking well", "At its best".

### "Worth drinking soon" (home page)

Use only wines with Cellar stock. Rank them by:

1. **Window ended in a past year:** "Past its best window – open soon"
2. **Window ends this year:** "Last year of its window"
3. **Window ends next year:** "Drink by next year"
4. **At its best**, then **Drinking well**, with sooner `drink_to` first
5. **Never suggest** a wine that isn't ready (T)

Show `suggestions_count` wines. Use each wine once, with no more than 3 from one `group` unless a filter is on. Filter buttons: All · Red · White · Sweet & port.

Each card shows the name, vintage, the reason in words, and where it is ("Bin D-3 – chest height, left wall"). Tapping the card opens the bottle screen.

Many of the family's own `drink_to` dates are stale (2025). Expect a long "past window" list at first. Eric will refresh the dates in the Sheet; don't "fix" them in code.

### Bin space

- **Used space** = Σ qty × `slot_<shape>` over the Cellar stock in that bin.
- **Free space** = `capacity_75cl` − used space, shown as whole bottles.
- When moving a bottle into a bin without room, warn: "Bin B-5 looks full – put it there anyway?" Allow it, because the capacities are estimates.
- Warn (here and in the weekly email) only when there'd be more bottles than the capacity, or the used space would be more than capacity + 1. Six Burgundy bottles count as 6.75 but do fit a half bin (Eric, 26 Dec 2026).
- Also warn when anything but a 75cl bottle is put on the pegs.

### Suggesting a bin for a bottle arriving in the cellar

Look for bins whose `default_group` matches the wine's `group` and that have enough free space. Prefer rows by readiness:

- **Drinking now or At its best:** rows C, D, then B, E.
- **Not ready:** rows F, A, then E, B.

Keep a wine together where possible, so prefer a bin that already holds the same wine. Offer the top 3; Dad can also pick any bin from the map.

### Describing a bin

Use: `"<bin> – <height word>, <wall words>"`.

- **Wall words:**
  - Left: "left wall, Nth bin from the door"
  - End: "end wall, facing you"
  - Right: "right wall, under the worktop"
- Pegs: "I-Pegs – pegs above the worktop, right wall". Trays: "Trays – magnum trays on the worktop".
- **Height words** come from the Bins tab, e.g. "chest height". Drop the metres for Dad.

### Actions (each one updates Stock and appends one Log row)

| Action | What changes |
| --- | --- |
| **Drunk** | Stock qty − n. Optional 1–5 star rating, asked *after* the confirmation and skippable. No written notes (Eric decided, 1 Dec 2026). |
| **Gave away** | As drunk, but logged as `gave_away`. |
| **Rated** | "Rate this wine" on any wine: a 1–5 star rating with no change to Stock (Eric's request, 21 Dec 2026). Undo removes it. |
| **Moved to bin…** | Take n from the old row; add to the wine's row in the new bin, or create one. |
| **Arrived in cellar** | From a Reserves or En Barrique row into a bin, using the bin suggestion. |
| **Sent to storage** | En Barrique → Reserves. |
| **Added** | Admin only: a new wine, or a new purchase of an existing wine. |
| **Adjusted** | Admin only: correct a count after a stocktake. |
| **Undo** | Reverses a log row, marks it `undone`, and logs `undo`. Allowed for the last 10 actions or 24 hours, whichever is fewer. |

### Edits made straight in the Sheet

Add an installable `onEdit` trigger. Any manual change in the Stock tab appends a `sheet_edit` row to the Log, with the cell, old value and new value in `note`. That way Eric's hotfixes are traceable too.

---

## Screens

1. **Home (cellar only):**
   - The "Worth drinking soon" cards, with their filters.
   - Two big buttons: **Find a bottle** and **Cellar map**.
   - A small menu with: Elsewhere (Reserves & En Barrique), History, Settings.
2. **Find a bottle:**
   - One big search box that matches name, producer, vintage or region, ignoring accents and capitals: "beaumont 2011" and "Beaumont" both work.
   - Results show the name, vintage, how many are in the cellar, and the bin(s).
   - Wines elsewhere show a quieter "In reserves" line.
3. **Bottle screen:**
   - Name, vintage, readiness in words, and the bin(s) described in words.
   - Three big buttons: **Drunk**, **Moved to…**, **Gave away**, each with a quantity stepper defaulting to 1.
   - If the wine is in two bins, ask which one first.
4. **Cellar map:** see the next section. Tapping a bin lists its wines; tapping a wine opens the bottle screen.
5. **Elsewhere:**
   - Reserves and En Barrique, grouped and searchable.
   - **Arrived in cellar** and **Sent to storage** buttons.
6. **History:** the Log, newest first, in sentences ("Dad drank 1 Château Beaumont 2011 from D-3 – Tue 3 Dec"), with an Undo option on recent rows.
7. **Settings and admin:**
   - Change user, with the name remembered per device.
   - Enter the key.
   - Admin-only actions (Added, Adjusted) behind a simple PIN stored in Script Properties.

---

## The cellar map

Build it in two steps: Phase 2 is a flat map that does the work, and Phase 3 is a 3D room for finding your way around.

### The room (Spiral Cellars "UnSpiral", Option E – drawing in `private/reference/`)

The walls in walking order from the door:

- **Left wall** (long, about 2727 mm): columns A–F.
  - Column A is half bins in rows 2–6, nearest the door.
  - Columns B–F are standard bins in rows 1–6.
- **End wall** (facing you as you walk in): columns G–H.
  - G-1 and H-1 are standard bins.
  - The display panel G-2 covers G-2–H-3: a pin board of 8 pegs holding bottles **two deep**, so 16 bottles.
  - G-4 covers G-4–H-4: one open double bin, the largest in the room, about 30 bottles (Dad, 26 Dec 2026). In early December two loose trays of 4 magnums stood in it, which is why it was once described as a shelf of display wedges; they're now on the worktop. The Sheet still has 8 magnums here. The 26 Dec 2026 handover swaps them for 16 ready-to-drink ports, but those moves are on hold until Eric has looked (`applyStocktakeG4()` makes them all; `applyTrayMagnums()` makes only the two Dad has confirmed).
  - Below that, four corner bins in two rows: G-5, H-5, G-6 and H-6.
- **Right wall** (about 1642 mm): a worktop at about 842 mm, with columns I–L in rows 5–6 underneath. Column I is at the far end and column L nearest the door.
  - Above the worktop (added by Dad, Dec 2026): four peg columns, `I-Pegs` to `L-Pegs`, each 6 sets of pegs × 2 bottles, 75cl only.
  - On the worktop: `Trays`, two movable magnum trays holding 4 magnums each (Dad, 26 Dec 2026).

Rows run 1 (top, about 2.1 m) down to 6 (floor), each about 360 mm tall, with an overall height of about 2262 mm. Read any dimensions not given here from the drawing.

### Phase 2: the flat wall map

- Three wall views (Left, End, Right) laid out like the drawing's elevations, with a tab or button to switch walls.
- Each bin is a large tappable tile showing its code, a short list of what's in it and the free space.
- The tile colour shows the readiness that covers most of its bottles: black = drink soon, yellow = drinking well, blue = not ready, white = empty. Dad is very colour blind and chose these (26 Dec 2026): never go back to green and amber, and always give the words too.
- In "Moved to…" mode the same map opens, with full bins dimmed.

### Phase 3: the 3D room

- three.js, with the camera starting at the doorway and looking in.
- The room is drawn realistically from the photo in `private/reference/` (Eric approved the mockup, 26 Dec 2026): one bottle drawn per bottle in stock, with a black, yellow, blue or white strip under each bin for readiness. Foil colours are made up, because the Sheet doesn't record them.
- Tapping a wall (raycast) animates the camera over about 0.6 s to face that wall square-on. Then the Phase 2 flat wall view takes over for tapping bins, because picking small 3D targets is hard on a phone.
- **Back** swings out to the room view.
- Respect `prefers-reduced-motion` by cutting instead of animating.
- Always offer a "Show as list" button.

---

## Backups and alerts (Apps Script time-driven triggers)

- **Nightly at about 2am:** export the whole Sheet as .xlsx into the Drive folder `backup_folder`, named `Cellar backup YYYY-MM-DD.xlsx`. Keep the newest `backup_keep` copies and delete older ones.
- **Weekly email to `alert_email`** (Monday morning), sent only if there's something to report:
  - wines whose window has ended
  - last bottles of a wine
  - En Barrique due dates that have passed
  - bins over capacity
  - Log rows marked as errors

---

## Build phases

Finish and test each phase before starting the next. Dad can use the app from the end of Phase 1.

**Phase 0 – Setup**

- Import the workbook into a Google Sheet and add the Apps Script project.
- Set `APP_KEY` and deploy.
- Create the GitHub repo with `.gitignore` containing `private/`.
- *Done when* `action=state` returns these totals: Cellar 747, Reserves 1,715, En Barrique 408, Check 20.

**Phase 1 – Core**

- Home suggestions, Find a bottle, the bottle screen with Drunk, Moved (typing a bin code for now) and Gave away, Undo, Log writing, the PWA and the key prompt.
- *Done when* on an iPhone you can search "labegorce", mark 1 drunk, see "5 left in C4" (now D-3), undo it, and see both rows in the Log.

**Phase 2 – Flat wall map**

- Wall views, bin contents, free space, and the map as the picker for "Moved to…".

**Phase 3 – 3D room**

- As described above.

**Phase 4 – Everything else**

- Elsewhere screen, Arrived and Sent, bin suggestions, History screen, admin Added and Adjusted, `onEdit` logging, nightly backup and weekly email.

**Phase 5 – Optional**

- Tasting notes and ratings view, "what we drank this year", and a print view of each wall.

### Bin codes (decided by Eric, 1 Dec 2026)

- The original codes were row letter + column number (C4 = row C, column 4), the opposite of Excel. Eric chose **column letter, dash, row number**: C4 became **D-3**.
- The dash is required, so a new code can never be confused with an old one (old D3 and new D-3 are different bins). When typing a bin, the app rejects an old-style code without a dash rather than guessing.
- The Sheet is renamed once, with `renameBinsToExcelStyle()` in Apps Script (`previewBinRename()` lists the changes first). It backs up first and changes the Bins tab (`bin`, `row`, `col`, `spans`), every Stock `bin`, and the Log's `from_bin`/`to_bin` together. Never by re-importing the workbook.
- The app reads either format, and for a while shows "(was C4)" on each bin's screen and in the print view.
- The workbook in `private/` still has the old codes. That's fine: it's never re-imported.

---

## The data and Dad's checks

The workbook in `private/` was built on 1 Dec 2026 from the spreadsheet Dad used to load the room. **All 8 of Dad's bin checks have been confirmed and applied**; the **Open checks** tab records what was decided.

- Two bins genuinely hold more than their estimated capacity: B-3, formerly C2 (about 22 bottles), and E-5 (30). The app must allow over-full bins and simply show them as full, with no error.
- Import this workbook once to create the Sheet (Phase 0).
- **Never re-import the workbook over the live Sheet once the app is in use.** That would wipe the Log and any bottles Dad has recorded. After that, fix data directly in the Stock tab or through the app; the `onEdit` log records it.

## Don'ts

- Don't add QR codes or bin labels that need scanning.
- Don't hard-code bin capacities, bottle counts or the key.
- Don't commit anything in `private/`.
- Don't add a build step, framework or database server without asking Eric.
- Don't change `wine_id` values, and don't delete Wines rows. A wine with no stock simply stops appearing.
