# Exportdatei aus Spliit

Testmaterial für den Import aus [Spliit](https://github.com/spliit-app/spliit). Keine Vorgabe wie die Testzettel, sondern eine echte Datei: erzeugt am 15.11.2026 mit einem lokal gestarteten Spliit (Image `ghcr.io/spliit-app/spliit:latest` vom 11.10.2026) und erfundenen Einträgen.

- `wg-sonnenallee.json`: die Datei, wie Spliit sie unter „Ausgaben → Exportieren → Als JSON exportieren“ ausliefert, unverändert.
- `wg-sonnenallee.spliit-balances.json`: die Salden, die Spliit selbst für diese Gruppe anzeigt, in Cent (positiv: bekommt Geld), und die Kennungen der Teilnehmenden.

Inhalt der Gruppe „WG Sonnenallee“ (Samu, Karl, Rosi, Toni), in Euro:

| Datum | Ausgabe | Betrag (€) | Bezahlt von | Aufteilung in Spliit |
| --- | --- | --- | --- | --- |
| 01.10.2026 | Miete Oktober | 1.200,00 | Karl | gleichmäßig auf alle, mit Notiz |
| 03.10.2026 | Kaufland | 42,17 | Samu | gleichmäßig auf alle (geht nicht auf) |
| 05.10.2026 | Pizza | 25,00 | Rosi | gleichmäßig auf Samu, Karl, Rosi (geht nicht auf) |
| 12.10.2026 | Ferienhaus Ostsee | 640,00 | Karl | nach Anteilen 2 : 2 : 1 : 1 |
| 14.10.2026 | Strom Nachzahlung | 187,33 | Toni | nach Prozent 40 / 20 / 20 / 20 |
| 20.10.2026 | Restaurant Geburtstag | 96,50 | Samu | nach Beträgen 28,90 / 28,90 / 38,70 (Samu, Karl, Rosi) |
| 22.10.2026 | Pfand zurück | −8,25 | Rosi | gleichmäßig auf alle |
| 25.10.2026 | Rückzahlung | 150,00 | Toni | Erstattung an Karl |
| 02.11.2026 | Getränkemarkt | 31,99 | Samu | gleichmäßig auf Samu, Karl, Toni (geht nicht auf) |
| 08.11.2026 | Rückzahlung | 100,00 | Rosi | Erstattung an Karl |

Die Einträge wurden absichtlich nicht in der Reihenfolge ihres Datums angelegt. Spliit und Splitti verteilen Rundungscent nach verschiedenen Regeln; bei dieser Gruppe weichen die Salden nach dem Import um höchstens zwei Cent von denen in Spliit ab.
