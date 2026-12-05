# Test receipts

Three Kaufland receipts, each in three forms:

- `kaufland-X.jpg`: photo, rotated upright. B and C carry highlighter and handwriting; that is not a use case.
- `kaufland-X.txt`: the receipt's lines typed by hand (header to tax table), as input for parser tests without Tesseract.
- `kaufland-X.expected.json`: expected result. Amounts in cents. `kind` is `item` or `deposit`. `quantity` and `unitPriceCents` are present only on quantity lines, `weightKg` only on goods sold by weight. `taxGrossCents` are the gross amounts of the tax table. `date` is `null` when the date is not visible on the photo.

For all three, the sum of the `items` equals `detectedTotalCents`.
