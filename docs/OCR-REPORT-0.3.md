# Text recognition results on the three test photos (version 0.3)

The command `cargo run --release -p splitti-ocr --example report` (`crates/ocr/examples/report.rs`) generates this report. It compares what the recognition reads from the three photos with the expected results in `tests/fixtures/receipts/*.expected.json`. The report for version 0.2 is in `docs/OCR-REPORT.md`.

- Recognition: tesseract 5.5.4, language pack `deu`
- Pipeline: preprocessing (crate `image` and own pixel routines) → find text fragments → Tesseract reads each fragment → build lines → Kaufland rules
- The “Note” column is written by hand. It names spots marked on the photo and spots where the typed template differs from the photo.

## Summary

| Receipt | Items recognized | Amounts correct | Names exact | Receipt total | Items add up to the total | Date |
| --- | --- | --- | --- | --- | --- | --- |
| Receipt A | 6 of 6 | 6 of 6 | 5 of 6 | 11,63 (expected 11,63) | yes | no date (expected no date) |
| Receipt B | 14 of 14 | 14 of 14 | 10 of 14 | 30,22 (expected 30,22) | yes | 2026-10-27 (expected 2026-10-27) |
| Receipt C | 12 of 12 | 9 of 12 | 4 of 12 | 28,29 (expected 28,29) | no | 2026-11-09 (expected 2026-11-09) |

How to read: “Amounts correct” and “Names exact” count against the template. For receipt C the template differs from the photo in two lines (see below). In these lines the recognition cannot match the template.

## Receipt A

Photo: `tests/fixtures/receipts/kaufland-a.png` – unmarked, badly crumpled, hard shadows along the folds.

| Expected | Amount | Recognized | Amount | Result | Note |
| --- | ---: | --- | ---: | --- | --- |
| KLC.Nougat Pockets | 2,79 | KLC.Nougat Pockets | 2,79 | correct |  |
| KVeg.No Milk | 0,95 | KVeg. N0 Milk | 0,95 | amount correct, name differs |  |
| Barilla Girandole | 3,00 | Barilla Girandole | 3,00 | correct |  |
| Hauchgenuss vegan | 2,00 | Hauchgenuss vegan | 2,00 | correct |  |
| Salami vegan | 1,00 | Salami vegan | 1,00 | correct |  |
| KLC.Käseaufschnitt | 1,89 | KLC.Käseaufschnitt | 1,89 | correct |  |

- Sum of the recognized items: 11,63. Recognized receipt total: 11,63.
- Tax table (gross): A 0,95 (expected 0,95), B 10,68 (expected 10,68). Matches the items: yes.

<details><summary>Lines read</summary>

```text
Preis FÜR
KLC.Nougat Pockets 2,79 B
>KVeg. N0 Milk 0,95 A
Barilla Girandole
3 * 1,00 3,00 B
Hauchgenuss vegan
2 * 1,00 2,00 B
Salami vegan 1,00 B
KLC.Käseaufschnitt 1,89 B
[ Sume ” 11,63
Karterzahlung "11,63
Steuer X Brutta Netto Steuer
A 19,00% 0,95 0,80 0,15
B 7,00% 10,68 3,96 0,70
Kartenzahlung
-K-U-N-D-E-N-B-E-L-E-G-
Kaufland DE 6310
Terminal-ID
TA-Nr 466688
Kartenzahlung
kontakt los
DEBIT MASTERCARD
FÜR 11,63
```

</details>

## Receipt B

Photo: `tests/fixtures/receipts/kaufland-b.png` – seven prices covered with orange highlighter, crumpled, slightly tilted.

| Expected | Amount | Recognized | Amount | Result | Note |
| --- | ---: | --- | ---: | --- | --- |
| KLC.Nougat Pockets | 2,79 | KLC.Nougat Pockets | 2,79 | correct |  |
| Ofenfr.Rucolapesto | 1,79 | Ofenfr.Rucolapesto | 1,79 | correct |  |
| Tradizion.Margher. | 1,79 | Tradizion.Margher. | 1,79 | correct (marked for review) |  |
| Paul. Spezi Zero | 0,95 | Paul. Spezi Zero | 0,95 | correct | Price covered with highlighter on the photo |
| Pfandartikel | 0,25 | Pfandartikel | 0,25 | correct | Price covered with highlighter on the photo |
| Iglo Brokkoli | 2,79 | 1910 Brokkoli | 2,79 | amount correct, name differs | Price covered with highlighter on the photo |
| Red Bull Energy | 1,76 | Red 3u11 Energy | 1,76 | amount correct, name differs |  |
| Pfandartikel | 0,50 | Pfandartikel | 0,50 | correct |  |
| KVeg.No Milk | 0,95 | KVeg.No Milk | 0,95 | correct |  |
| Rotbusch Sahne-Ka. | 2,49 | Rotbusch Sahne-Ka. | 2,49 | correct | Price covered with highlighter on the photo |
| Maultaschen vegan | 2,29 | Maultaschen vegan | 2,29 | correct | Price covered with highlighter on the photo |
| Kartoffeln 2,5kg | 3,79 | Kartoffeln 2,5Kg | 3,79 | amount correct, name differs | Price covered with highlighter on the photo. Template differs from the photo: the photo shows “2,5Kg” |
| Kveg. Tofu Natur | 2,29 | Kveg. Tofu Natur | 2,29 | correct | Price covered with highlighter on the photo |
| Gelbstecker 10 st. | 5,79 | Gelbstecker 10 St. | 5,79 | amount correct, name differs | Template differs from the photo: the photo shows “10 St.” |

- Sum of the recognized items: 30,22. Recognized receipt total: 30,22.
- Tax table (gross): A 10,20 (expected 10,20), B 20,02 (expected 20,02). Matches the items: not checkable.

<details><summary>Lines read</summary>

```text
' n
Preis EUR
KLC.Nougat Pockets 2,79 B
Ofenfr .Rucolapesto 1,79 B
Tradizion.Margher. \’‚798
Paul. Spezi Zero 0,95 A
Pfandartikel 0,25 A
1910 Brokkoli 2,79ß
Red 3u11 Energy
2 * 0,88 1,76 A
Pfandartikel 2 * 0,25 1,50 A
KVeg.No Milk 0,95 A
Rotbusch Sahne-Ka, 2,49 B'
Maultaschen vegan 2,29 B
Kartoffeln 2,5Kg 3,79 B
Kveg. Tofu Natur 2,29 B
Gelbstecker 10 St. 5,79 A
Sume 30,22 ı
Kar tenzahlung "30,22
Steuer % Brutto Netto Steuer
A 19,00% 10,20 1, D7 1,63
B 7,00% 20,02 18,71 1,31
Kartenzahlung
K-U-N-D-E-N-B-E-L-E-G
Kaufland DE 6310
Yerminal ID :
TA-NT
Kartenzahlung
Kontakt 1085
Visa
EUR 30,22
PAN l
Karte 0
FMV-ATD
VU-Nr
Genehmigungs-Nr
Datum 27.10,26
```

</details>

## Receipt C

Photo: `tests/fixtures/receipts/kaufland-c.png` – five prices circled with a green pen, handwriting at the top, crumpled.

| Expected | Amount | Recognized | Amount | Result | Note |
| --- | ---: | --- | ---: | --- | --- |
| KLC.Käseaufschnitt | 1,89 | XLC.Kasee\iSeaufschnitt | 1,89 | amount correct, name differs |  |
| KLC TaTü 4lg 15x10 | 1,75 | ALC 17U 41g 15x10 | 1,75 | amount correct, name differs |  |
| KLC.Backpapier | 0,79 | C.Backpapier | 0,79 | amount correct, name differs |  |
| Teek.Türk.Apfel | 1,19 | Teek.Türk.Apfel | 2,49 | amount differs | Template differs from the photo: the photo shows 2,49. Price circled by hand on the photo |
| Teek.Strawb.Chees. | 2,49 | Taek.Strawb.Chees | 2,49 | amount correct, name differs | Price circled by hand on the photo |
| K.Sandwichtoast VK | 2,49 | Sancdwichtoast VK | 1,19 | amount and name differ | Template differs from the photo: the photo shows 1,19 |
| Ostm.Knoblauch | 2,29 | Istm.Knoblauch | 2,29 | amount correct, name differs |  |
| KLC Vollwaschm. | 4,25 | KLC Vollwaschm. | 4,25 | correct |  |
| Meggle Die Vegane | 2,09 | Meggle Die Vegane | 2,09 | correct |  |
| Barilla Pesto Ros. | 5,64 | Barilla Pesto Ros. | 5,64 | correct | Price circled by hand on the photo |
| Ba.Pesto getr.Tom. | 1,88 | 3a.Pesto getr.Tom. | 1,88 | amount correct, name differs | Price circled by hand on the photo |
| Äpfel Pink Lady kg | 1,54 | Apfel Pink Lady kg | 11,54 | amount and name differ | Price circled by hand on the photo |

- Sum of the recognized items: 38,29. Recognized receipt total: 28,29.
- Tax table (gross): A 6,79 (expected 6,79), B not recognized (expected 21,50). Matches the items: not checkable.

<details><summary>Lines read</summary>

```text
MMa
Preis EUR
XLC.Kasee\iSeaufschnitt 1,89 B
ALC 17U 41g 15x10 1,75 A
\C.Backpapier 0,79 A
Taek ‚Strawb .Chees/ 2,49 °
Teek ‚Türk .Apfel 2,49 B
<.Sancdwichtoast VK 1,19 B'
Istm.Knoblauch 2,29 B
KLC Vollwaschm. 4,25 A
Meggle Die Vegane 2,09 B
Barilla Pesto Ros.
3 * 1,88 5,64 B'
3a.Pesto getr.Tom. 1,88 B'
Apfel Pink Lady kg
0,440 kg 11,54 B
Sume 28,29
Karterzahlung “28,29
Steuer % Brutto |Netto Steuer
A 19,00% 6,79 5,71 1,08
3 7,00% 21,50 20,09 1,41
Kartenzahlung
-K-U-N-D-| L-N-B-E-L. E-G-
Kauf land DE 6310
Terminal-ID :
TA-Nr
Kartenzahlung
kontakt 1os
DEBIT MASTERGARD
EUR 28,29
PAN
Karte 0
EMV-AID
VU-Nr
Genehmigungs-Nr
Datum 09,11,26
```

</details>
