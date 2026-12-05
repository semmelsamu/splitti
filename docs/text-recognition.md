# Text recognition

`crates/ocr` turns a receipt photo into items. It has two separate parts: image to text lines, and text lines to items. The second part is pure logic and testable without Tesseract.

## Pipeline

1. **Preprocessing:** accept the image (JPEG, PNG or WebP) and apply the camera rotation. Scale the long side to about 2000 pixels. Find the paper and cut away the background. Convert to grayscale and even out shadows and creases locally.
2. **Segmentation:** group connected print blobs into text fragments. Cut each fragment straight along its own slope. Tesseract's own page analysis joins names and prices wrongly on crumpled receipts, so the crate does not use it.
3. **Reading:** Tesseract reads each fragment in single-line mode, in three contrast variants. Identical readings add up their confidence. Readings in the form of a price, quantity or weight get a bonus.
4. **Lines:** the positions of the fragments give lines with text on the left and amount on the right.
5. **Kaufland parser:** lines to items, receipt total, tax table and date.
6. **Fallback:** if nothing usable is recognized, an empty receipt with the image opens.

Details that keep the result stable:

- The scaling and blurring in `crates/ocr/src/scale.rs` compute like sharp/libvips. The thresholds of the segmentation depend on single gray levels. Photos over 2000 pixels use Lanczos3 from `image` and are not bit-identical to libvips.
- The standard German model (tessdata 4.1.0) lies in `tessdata/`. The small "fast" model of the Debian package misreads prices.
- Tesseract runs with `OMP_THREAD_LIMIT=1`. More threads make single lines slower.
- The server recognizes one receipt at a time.
- `OcrConfig::debug_dir` keeps the fragment images that Tesseract reads.

Scan condition: the receipt is photographed upright. Recognition must cope with crumpled receipts and shadows.

## Kaufland layout

- The article block starts after "Preis EUR" and ends at the line "Summe". Payment method, tax table and card data below it have no cost effect.
- Every article line ends with price and tax code (A or B).
- Quantity: with "3 * 1,00" the article name without price is on the line above. The quantity line carries the total price.
- Weight: "0,440 kg" also stands below the article name and carries the price.
- Deposit: "Pfandartikel" directly follows the drink. With several bottles, the quantity is on the same line ("2 * 0,25").
- Second check: the gross amounts of the tax table add up to the receipt total. Per tax code, they add up to the sum of the matching articles.

Rules for unclear lines:

- A minus line directly below an article reduces that article. It applies to the whole purchase if it stands after "Zwischensumme", has "Einkauf", "gesamt" or "alles" in its text, or stands before the first article. Then it is spread in proportion to price. If an article would become zero or negative, the discount stays its own item. Negative "Pfand" or "Leergut" lines are a deposit item. No test receipt has a discount, so made-up text inputs test these rules.
- An unreadable price gives an item with 0,00 € and the mark "check". If it is the only one and the receipt total is known, the total fills in the price.
- If quantity × unit price does not give the printed total price, the value that fits the receipt total or the tax gross applies. Otherwise the item keeps the printed price and gets the mark.
- The receipt total has three sources: the line "Summe", the payment line and the sum of the tax table. The value that most sources name applies. On a tie, this order applies.

## Test receipts

`tests/fixtures/receipts/` holds three Kaufland receipts. They stay unchanged.

- `kaufland-a.png` etc.: the photos, upright
- `kaufland-a.txt` etc.: the lines of the receipt, typed by hand, as input for the parser tests
- `kaufland-a.expected.json` etc.: the expected result. For all three, the items add up exactly to the receipt total.

Acceptance:

- The parser gives exactly `*.expected.json` for the three text inputs.
- On the photos, recognition gets total, date and at least these amounts right: 6 of 6 (A), 14 of 14 (B), 11 of 12 (C). `crates/ocr/tests/ocr_photos.rs` checks this.
- Photos B and C carry highlighter and handwriting. On C, recognition misreads a circled price. Input C differs from photo C in two lines, and the photo test checks the amounts that the photo shows.

`cargo run --release -p splitti-ocr --example report` writes a detailed report per line to `target/ocr-report.md`.
