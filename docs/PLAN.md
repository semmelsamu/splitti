# Splitti – Plan

As of: 12.11.2026

## Goals and non-goals

Splitti is a self-hosted web app with which a group scans receipts and assigns each item to individual members with a tap. The app does the calculation, and the receipt image stays attached to the receipt as proof.

Goals of the first version:

- Photograph receipts, recognize items locally and show them as a digital receipt
- Choose per item who bears it (opt-in), and save with one click
- Overwrite, add and delete recognized items
- Manual entries without a receipt: one amount for specific people, or a receipt with items created by hand
- Balances per person and settling debts
- Several groups, access without an account via a secret link
- Installable on the phone as a PWA

Non-goals:

- Accounts, logins or roles
- Access from outside the home network
- Cloud services for text recognition or storage
- Connection to a bank or PayPal
- Native apps for iOS or Android

Postponed: taking over the data from the previous app, queuing photos on the way, unequal shares of an item, and currencies other than euro.

## Core flow

```mermaid
flowchart LR
  scan[Scan receipt] --> ocr[Text recognition] --> check[Check items]
  manual[Manual receipt] -->|without receipt photo| check
  check --> assign[Tap people] --> q{Everything assigned?}
  q -->|no| assign
  q -->|yes| save[Save] --> bal[Balances up to date]
```

A scanned and a manually created receipt go through the same steps from "Check items" on. As long as an item is assigned to nobody, the path leads back to tapping.

## Screens

The app gets by with nine screens; the split screen is the core. The wireframes of all nine screens are HTML files in `docs/wireframes/` (phone format 390 × 844). They define structure, content and texts, not the final look.

| Screen | Wireframe | Purpose | Main elements |
| --- | --- | --- | --- |
| Start | `start.html` | Groups on this device | List of known groups, "Create group", joining via link |
| Create group | `create-group.html` | Create a new group | Group name, your own name, further members; then the group overview opens |
| Who are you? | `who-are-you.html` | Assign the device to a member | Tap a member or create a new one; remembered per device and group |
| Group overview | `group-overview.html` | State of the group | Balances of all members, latest receipts, "Scan" and "Manual" |
| Scan | `scan.html` | Capture a receipt | Camera or photo from the gallery, hint "Photograph the receipt upright", recognition progress |
| Split receipt | `split-receipt.html` | Assign items | Receipt image, payer, item list with member chips, total check, "Save" |
| Manual entry | `manual-entry.html` | Costs without a receipt | Amount and people, or an empty receipt with its own items |
| Receipt detail | `receipt-detail.html` | Traceability | Receipt image, items with shares, who changed what and when |
| Balances and settle up | `settle-up.html` | Settle debts | Who owes whom how much, "Record payment" |

The group settings (name, members, share link, change your own assignment) hang off the group overview as a subpage. "Share link" opens the device's share menu.

## Split rules

Each item is split evenly among the members selected for it; with no selection nobody bears it.

**Assignment (opt-in)**

- A new item is assigned to nobody. Saving is only possible once every item has at least one person or has been deleted.
- Shortcuts against many clicks: "all" per item, and marking several items and assigning them together.
- The payer is preset to this device's member and can be changed.

**Correction**

- The description and price of each item can be overwritten.
- Items can be added and deleted.

**Special lines**

- Quantity lines ("2 * 0,99") and weight lines are merged with their article into one item.
- Deposit is a normal item and is assigned by hand like any other.
- A discount directly below an article reduces its price. A discount on the whole purchase is distributed across all items in proportion to price.
- Lines without cost effect (VAT, payment method, loyalty points) are discarded.

**Total check**

- The sum of the items is compared with the recognized receipt total. A difference is shown visibly above the save button.
- The sum of the items is what counts for the accounting, not the recognized receipt total.

**Rounding**

- Calculation is in whole cents.
- Per receipt, each person's exact share is summed across all items and only then rounded. This way nobody deviates by more than one cent per receipt.
- Leftover cents go to the people with the largest rounding remainder. On a tie the order alternates from receipt to receipt, so it does not always hit the same person.
- Worked example (receipt A, 11,63 €): Nougat Pockets 2,79 to You and Rosi; No Milk 0,95 to You; Girandole 3,00 to all four; Hauchgenuss 2,00 to You and Karl; Salami 1,00 to Karl; Käseaufschnitt 1,89 to You and Karl. Exact shares: You 5,04, Karl 3,695, Rosi 2,145, fourth person 0,75. Result: You 5,04 and fourth person 0,75; Karl and Rosi have the same remainder, one of them gets the leftover cent (3,70 and 2,14 or 3,69 and 2,15). The sum is 11,63 in both cases.

**Balances and settling up**

- A person's balance = paid by them minus their share, across all receipts and payments of the group.
- "Settle up" suggests the fewest transfers that bring all balances to zero. A completed transfer is recorded as a payment.

## Groups and access

Whoever has a group's link may do everything in it; there are no accounts or roles.

- Whoever creates a group gives the group name, their own name and, if they like, the further members; their device is thereby assigned to them. This produces a link with a long random code. The link is the only key to the group.
- Members are names with a color or image, not accounts. Anyone with the link can add and remove members.
- Whoever opens the group via the link picks their name from the member list the first time, or creates themselves anew. The device remembers the choice and uses it to preset payer and "changed by".
- A member with existing entries is deactivated on removal, not deleted, so that old receipts and balances stay correct.
- Because everyone may change everything, the group keeps a change history, and deleted receipts can be restored.

## Data model

Everything hangs off the group, and a manual entry is a receipt with a single item. So there is only one calculation path for scanned and manual costs.

| Object | Main fields | Note |
| --- | --- | --- |
| Group | name, link code | Root of all other objects; currency is always euro |
| Member | group, name, color or image, active | No account; "active" instead of deleting |
| Receipt | group, payer, date, merchant, recognized receipt total, image, source (scan or manual), deleted at | No image for manual receipts |
| Item | receipt, description, amount in cents, kind (article, deposit, discount), order | Amount after deducting related discounts |
| Share | item, member | One entry per selected person; equal parts |
| Payment | group, from, to, amount in cents, date | Settlement between two members |
| Change | group, member, time, affected object, kind of change | Feeds the change history |

## Architecture and hosting

```mermaid
flowchart LR
  phone[Phone: PWA in the browser] -->|HTTPS| proxy[Nginx Proxy Manager]
  phone -.->|DNS query| pihole[Pi-hole: local DNS name]
  subgraph server[Home server, Docker, reachable only in the home network]
    proxy --> app[Splitti container: Astro, React, API, Tesseract]
    app --> data[(Folder data: SQLite and receipt images)]
    pihole
  end
```

- **Operation:** A Docker Compose stack on the home server, reachable via its own subdomain that Pi-hole resolves in the home network. There is no port forwarding to the outside. Nginx Proxy Manager and Pi-hole already exist and are not part of this repo.
- **HTTPS:** Camera and PWA installation only work in the browser over HTTPS. Nginx Proxy Manager provides the certificate; the app itself only speaks HTTP.
- **Text recognition:** The server (i5, 4 GB RAM, no graphics card) is not enough for a local vision model. So classic text recognition runs on the CPU, followed by a rule set for the Kaufland layout; further shops come later as their own rule sets. The interface (image in, items out) stays replaceable.
- **Data:** One SQLite file and a folder for receipt images, together in one directory.
- **PWA:** The app is installable and starts like a native app. Capturing and saving need the connection to the server.

## Tech stack

Splitti is an Astro application with a React interface and SQLite that runs as one container.

| Component | Choice | Note |
| --- | --- | --- |
| Framework | Astro in server mode with the Node adapter | One process delivers pages and API endpoints |
| Interface | React as one app island with its own routing | All nine screens are interactive; Astro delivers shell, manifest and API |
| Language | TypeScript in strict mode | Same types for interface, API and calculation core |
| Database | SQLite with Drizzle ORM and migrations | Migrations run automatically on start |
| Styling | Tailwind CSS | Implemented after the wireframes, texts in German |
| Text recognition | Tesseract with the German language pack, preprocessing with sharp | In the same container as the app |
| Tests | Vitest for calculation core and parser, Playwright for the core flows | Both run without a phone and without a server |
| PWA | Web app manifest and service worker for the app shell | No offline capture |

Money amounts are whole cents everywhere, never decimals. Which groups a device knows and who you are in them is stored by the browser, not the database.

## Database schema

Seven tables map the data model; deletion happens only via a timestamp, so that receipts can be restored.

| Table | Columns |
| --- | --- |
| groups | id, name, token (unique), created_at |
| members | id, group_id, name, color, active, created_at |
| receipts | id, group_id, paid_by, date, merchant, detected_total_cents, image_path, source (scan or manual), created_by, created_at, deleted_at |
| items | id, receipt_id, label, amount_cents, kind (item, deposit, discount), position |
| shares | item_id, member_id (together the key) |
| payments | id, group_id, from_member, to_member, amount_cents, date, created_by, created_at, deleted_at |
| changes | id, group_id, member_id, at, entity, entity_id, action, summary |

## API

Every endpoint hangs below the group's link code; the code in the path is the only authorization.

| Method and path | Purpose |
| --- | --- |
| POST /api/groups | Create a group with name, your own name and members; returns the link code |
| GET /api/groups/:token | Group, members and balances |
| PATCH /api/groups/:token | Rename the group |
| POST /api/groups/:token/members | Add a member |
| PATCH /api/groups/:token/members/:id | Rename or deactivate a member |
| POST /api/groups/:token/scan | Upload a receipt image; returns recognized items as a draft, does not save a receipt yet |
| GET /api/groups/:token/receipts | The group's receipts |
| POST /api/groups/:token/receipts | Save a receipt with items and shares |
| GET /api/groups/:token/receipts/:id | Receipt with items, shares and history |
| PUT /api/groups/:token/receipts/:id | Change a receipt |
| DELETE /api/groups/:token/receipts/:id | Delete a receipt (restorable) |
| POST /api/groups/:token/receipts/:id/restore | Restore a receipt |
| GET /api/groups/:token/receipts/:id/image | Receipt image |
| GET /api/groups/:token/settlement | Suggested transfers |
| POST /api/groups/:token/payments | Record a payment |
| DELETE /api/groups/:token/payments/:id | Delete a payment |
| GET /api/groups/:token/changes | Change history |
| GET /api/health | Sign of life for Docker |

On every save the server checks that every item has at least one share, all amounts are whole cents and all members belong to the group.

## Text recognition in detail

Recognition consists of two separate parts: image to text lines, and text lines to items. The second part is pure logic and is checked against the test receipts.

1. **Preprocessing:** accept the image (JPEG or PNG), apply the camera rotation from the image data, bring the long side to about 2000 pixels, convert to grayscale, normalize contrast.
2. **Text recognition:** Tesseract returns words with position; from these, lines with text on the left and amount on the right are formed.
3. **Kaufland parser:** The article block starts after "Preis EUR" and ends at "Summe". An article line is text, amount and tax code A or B. A quantity or weight line belongs to the name above it and carries the price. "Pfandartikel" is marked as deposit.
4. **Check values:** Receipt total and tax table are read and compared with the sum of the items.
5. **Fallback:** If nothing usable is recognized, an empty receipt with the image opens and the items are entered by hand.

Scan condition for the first version: the receipt is photographed upright; automatic rotation beyond the camera rotation is left out. Recognition must cope with crumpled receipts and shadows.

## Operation and updates

Installation and update are one command each in the repo folder, and the data survives every update.

- **Installation:** clone the repo into the home folder, change into the folder, `docker compose up -d --build`.
- **Update:** `git pull`, then `docker compose up -d --build` again. A `docker compose down` beforehand is not necessary, but must not break anything.
- **Data:** Database and receipt images live in the folder `data` in the repo directory, which is mounted into the container and excluded from Git. The folder survives updates and `down`; a backup is a copy of this folder.
- **Continuous operation:** The container runs in the background and starts by itself after a server restart (`restart: unless-stopped`).
- **Settings:** The port is in a `.env` file; Nginx Proxy Manager points at this port.
- **Proxy network:** The Compose file contains a prepared, commented-out spot for the external Docker network of Nginx Proxy Manager, into which only the network name needs to be entered. Template: `docs/compose.template.yaml`.

## Milestones

Seven milestones in a fixed order; each is only done when its acceptance check is automatically green.

| No. | Milestone | Content | Acceptance |
| --- | --- | --- | --- |
| 1 | Scaffold | Astro, React, SQLite, Dockerfile, Compose file, tests and build in GitHub Actions | `docker compose up` starts, `/api/health` answers, tests run |
| 2 | Text recognition | Preprocessing, Tesseract, Kaufland parser | The parser returns exactly the expected items for the three text inputs; the result on the real photos is in the repo as a report |
| 3 | Calculation core | Split, rounding, balances, settle up as pure functions | Tests: sum of shares equals receipt total, deviation at most one cent per person, balances add up to zero, settle up brings everyone to zero, worked example receipt A is correct |
| 4 | Groups | API and screens Start, Create group, Who are you?, Settings | Browser test: create a group, open the link, choose a member |
| 5 | Receipts | Scan, split receipt, manual entry, receipt detail, history, delete and restore | Browser test: upload a test receipt, assign, save, change, delete, restore |
| 6 | Balances | Group overview, settle up, payments | Browser test: balances are correct after two receipts and one payment |
| 7 | PWA and wrap-up | Manifest, service worker, icons, usability in phone format, operating instructions | Installability checked, all tests green, instructions for installation and update in the README |

## Working rules for Claude Code

Claude Code works through the milestones in order without asking back until the app is done. If an acceptance check does not turn green, it tries other approaches and only stops when it really cannot get further.

- Implement per milestone, tests green, commit to the main branch. Issues are optional.
- For a gap in the plan, choose the most obvious solution and note it with reasons in `docs/DECISIONS.md`.
- No milestone counts as done with red tests; tests are not weakened to turn green.
- Build nothing outside the plan: no accounts, no access from outside, no cloud services.
- At the end, a report on what could not be checked automatically: camera on a real phone, HTTPS via the proxy, recognition on new receipts.

## Test receipts

Three Kaufland receipts serve as test material; for all three the expected items add up exactly to the receipt total. The files are in `tests/fixtures/receipts/`:

- `kaufland-a.jpg`, `kaufland-b.jpg`, `kaufland-c.jpg`: the photos, rotated upright
- `kaufland-a.txt` etc.: the receipt's lines typed by hand, as input for parser tests
- `kaufland-a.expected.json` etc.: the expected result

Photos B and C carry highlighter and handwriting. That is not a use case, since unmarked receipts are scanned in operation. If recognition on these two photos deviates only at marked spots, that does not count as an error; it is noted in the report.

What the receipts show about the layout:

- **Article block:** Every article line ends with price and tax code (A or B). The block ends at the line "Summe"; payment method, tax table and card data below are discarded.
- **Quantity:** With "3 * 1,00" the article name without price is on the line above, the total price on the quantity line.
- **Weight:** "0,440 kg" likewise stands below the article name and carries the price.
- **Deposit:** "Pfandartikel" directly follows the drink; with several bottles, with the quantity on the same line ("2 * 0,25").
- **Second check:** The gross amounts of the tax table add up to the receipt total and, per tax code, to the sum of the matching articles.

Expected recognition result (item names as printed on the receipts):

| Receipt | Item | Amount (€) |
| --- | --- | --- |
| A · Summe 11,63 | KLC.Nougat Pockets | 2,79 |
| A | KVeg.No Milk | 0,95 |
| A | Barilla Girandole (3 × 1,00) | 3,00 |
| A | Hauchgenuss vegan (2 × 1,00) | 2,00 |
| A | Salami vegan | 1,00 |
| A | KLC.Käseaufschnitt | 1,89 |
| B · 27.10.2026 · Summe 30,22 | KLC.Nougat Pockets | 2,79 |
| B | Ofenfr.Rucolapesto | 1,79 |
| B | Tradizion.Margher. | 1,79 |
| B | Paul. Spezi Zero | 0,95 |
| B | Pfandartikel | 0,25 |
| B | Iglo Brokkoli | 2,79 |
| B | Red Bull Energy (2 × 0,88) | 1,76 |
| B | Pfandartikel (2 × 0,25) | 0,50 |
| B | KVeg.No Milk | 0,95 |
| B | Rotbusch Sahne-Ka. | 2,49 |
| B | Maultaschen vegan | 2,29 |
| B | Kartoffeln 2,5kg | 3,79 |
| B | Kveg. Tofu Natur | 2,29 |
| B | Gelbstecker 10 st. | 5,79 |
| C · 09.11.2026 · Summe 28,29 | KLC.Käseaufschnitt | 1,89 |
| C | KLC TaTü 4lg 15x10 | 1,75 |
| C | KLC.Backpapier | 0,79 |
| C | Teek.Türk.Apfel | 1,19 |
| C | Teek.Strawb.Chees. | 2,49 |
| C | K.Sandwichtoast VK | 2,49 |
| C | Ostm.Knoblauch | 2,29 |
| C | KLC Vollwaschm. | 4,25 |
| C | Meggle Die Vegane | 2,09 |
| C | Barilla Pesto Ros. (3 × 1,88) | 5,64 |
| C | Ba.Pesto getr.Tom. | 1,88 |
| C | Äpfel Pink Lady (0,440 kg) | 1,54 |

## Decisions

| Question | Decision |
| --- | --- |
| Server hardware | i5, 4 GB RAM, no graphics card: classic text recognition on the CPU |
| Shops | Kaufland first |
| Unequal shares | No, always equal parts |
| Queue photos on the way | Not in the first version |
| Currency | Euro only |
| Data from the previous app | Yes, after the first version |
| Name | Splitti |
| Framework | Astro with React |
| Way of working | Work through until done, commits to the main branch, issues optional |

Still without test material: receipts with a discount or coupon line and receipts from other shops. The discount rules are therefore only tested with made-up text inputs.
