# Export file from Spliit

Test material for the import from [Spliit](https://github.com/spliit-app/spliit). Not a specification like the test receipts, but a real file: created on 15.11.2026 with a locally started Spliit (image `ghcr.io/spliit-app/spliit:latest` from 11.10.2026) and made-up entries.

- `wg-sonnenallee.json`: the file as Spliit delivers it under "Expenses → Export → Export as JSON", unchanged.
- `wg-sonnenallee.spliit-balances.json`: the balances Spliit itself shows for this group, in cents (positive: gets money), and the participants' IDs.

Contents of the group "WG Sonnenallee" (Samu, Karl, Rosi, Toni), in euros. The expense titles are the German data in the file:

| Date | Expense | Amount (€) | Paid by | Split in Spliit |
| --- | --- | --- | --- | --- |
| 01.10.2026 | Miete Oktober | 1.200,00 | Karl | evenly among all, with a note |
| 03.10.2026 | Kaufland | 42,17 | Samu | evenly among all (does not divide evenly) |
| 05.10.2026 | Pizza | 25,00 | Rosi | evenly among Samu, Karl, Rosi (does not divide evenly) |
| 12.10.2026 | Ferienhaus Ostsee | 640,00 | Karl | by shares 2 : 2 : 1 : 1 |
| 14.10.2026 | Strom Nachzahlung | 187,33 | Toni | by percentage 40 / 20 / 20 / 20 |
| 20.10.2026 | Restaurant Geburtstag | 96,50 | Samu | by amounts 28,90 / 28,90 / 38,70 (Samu, Karl, Rosi) |
| 22.10.2026 | Pfand zurück | −8,25 | Rosi | evenly among all |
| 25.10.2026 | Rückzahlung | 150,00 | Toni | reimbursement to Karl |
| 02.11.2026 | Getränkemarkt | 31,99 | Samu | evenly among Samu, Karl, Toni (does not divide evenly) |
| 08.11.2026 | Rückzahlung | 100,00 | Rosi | reimbursement to Karl |

The entries were deliberately not created in date order. Spliit and Splitti distribute rounding cents by different rules; for this group the balances after the import differ from those in Spliit by at most two cents.
