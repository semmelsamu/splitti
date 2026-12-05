# Away mode

Nobody can reach the server from outside the home network. Away from home, the app shows the last known balances and queues photos and entries. Everything else needs the server.

## What the device stores

IndexedDB, database `splitti`, three stores (`web/src/app/away-store.ts`):

- `states`: link code → last answer of `GET /groups/:token`, with its time. `api.getGroup` writes it on every successful answer.
- `queue`: queued photos and entries. The key is the `Idempotency-Key`.
- `scans`: recognized receipts from queued photos, until somebody splits and saves them.

The device stores no receipts, history or images from the server. On the first queuing, the app asks the browser to keep the storage (`navigator.storage.persist`).

## Without the server

- The server counts as unreachable when it does not answer, when the request aborts, or on 502, 503 or 504. Network status of the phone does not matter.
- Every screen shows "No connection to the server. Are you on your home network?" with "Try again". An open screen stays.
- The start page goes to `/away`. When the server comes back, you stay there and see "Open the app".
- "Queue entry" needs a stored state of the group and an active member on this device. Photos always work.
- If "Scan receipt" already has a photo and the server is missing, the screen hands the photo to "Queue photo". The photo goes into the queue only on a tap.

## Upload

- The upload runs only while the app is open (`web/src/app/away-sync.ts`). There is no background sync. It starts:
  - at start and when the server becomes reachable
  - when the app comes to the foreground
  - right after queuing, editing or "Send again"
- One entry after the other, oldest first, never two runs at a time. Two tabs may both send. The `Idempotency-Key` makes this harmless.
- The history names the member of the device at queuing time, not at upload time.
- No answer or 502/503/504: the entry waits. 4xx: the entry is `failed` with the sentence of the server and is not sent again by itself. Other 5xx: the entry waits, and the run continues with the next one.
- After three aborts while the server is reachable, the entry is `failed`. "Send again" uses the same key.
- An entry becomes a receipt. A photo becomes a recognized receipt in `scans` and appears under "Queued receipts" in the group overview.
- "Edit" and "Discard" work for waiting and rejected entries. An edited entry keeps its key.

## Recognized receipts

- "Split" stores the draft through `draft.ts` and opens `/g/:token/receipt/new`. After saving, the entry leaves `scans`.
- The server deletes draft images after one day. If the image is missing, "Split" sends the photo again under a new key.
- "Remove group from this device" also deletes the stored state, the queue and the recognized receipts of the group. The dialog warns about waiting entries.

## New version

The service worker precaches the built app and answers navigations with `index.html`, never `/api/` or `/up`. A new worker waits. Every screen shows "New version available" with "Update". On the first visit, the worker takes over at once.
