//! The whole recognition on the three real photos. Needs the `tesseract` program
//! (set `TESSERACT_BIN` if it is not on the search path); the language model
//! comes from `tessdata/` in the repo (or from `TESSDATA_DIR`).
//!
//! What is asserted is what matters for splitting costs and what proved stable:
//! amounts, total, date. Exact names are not asserted letter by letter; the
//! detailed result per line is in docs/OCR-BERICHT-0.3.md.

use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use splitti_ocr::{ItemKind, OcrConfig, ParsedReceipt, Recognition, recognize_receipt};

fn repo() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn config() -> OcrConfig {
    let tessdata = std::env::var_os("TESSDATA_DIR").map_or_else(|| repo().join("tessdata"), PathBuf::from);
    let mut config = OcrConfig::new(tessdata);
    if let Some(program) = std::env::var_os("TESSERACT_BIN") {
        config.tesseract_bin = PathBuf::from(program);
    }
    config
}

fn fixture(file: &str) -> Vec<u8> {
    let path = repo().join("tests/fixtures/receipts").join(file);
    std::fs::read(&path).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

fn recognize_photo(name: &str) -> Recognition {
    recognize_receipt(&fixture(&format!("kaufland-{name}.png")), &config()).expect("the recognition runs")
}

fn expected(name: &str) -> ParsedReceipt {
    serde_json::from_slice(&fixture(&format!("kaufland-{name}.expected.json")))
        .expect("the expected result is readable")
}

fn amounts(receipt: &ParsedReceipt) -> Vec<i64> {
    receipt.items.iter().map(|item| item.amount_cents).collect()
}

/// Levenshtein distance.
fn distance(a: &str, b: &str) -> usize {
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    let mut previous: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut current = vec![i];
        for j in 1..=b.len() {
            let substitution = previous[j - 1] + usize::from(a[i - 1] != b[j - 1]);
            current.push(substitution.min(previous[j] + 1).min(current[j - 1] + 1));
        }
        previous = current;
    }
    previous[b.len()]
}

/// Receipt A: unmarked, heavily crumpled.
mod receipt_a {
    use super::*;

    static GOT: LazyLock<Recognition> = LazyLock::new(|| recognize_photo("a"));

    #[test]
    fn finds_every_position_with_the_right_amount_in_order() {
        assert_eq!(amounts(&GOT.receipt), amounts(&expected("a")));
    }

    #[test]
    fn joins_the_quantity_lines_with_their_articles() {
        let quantities = |receipt: &ParsedReceipt| receipt.items.iter().map(|item| item.quantity).collect::<Vec<_>>();
        assert_eq!(quantities(&GOT.receipt), quantities(&expected("a")));
    }

    #[test]
    fn reads_the_total_and_the_positions_add_up_to_it() {
        assert_eq!(GOT.receipt.detected_total_cents, expected("a").detected_total_cents);
        assert_eq!(GOT.checks.total_matches, Some(true));
    }

    #[test]
    fn reads_the_names_with_at_most_a_few_wrong_characters() {
        let want = expected("a");
        for (index, item) in GOT.receipt.items.iter().enumerate() {
            let label = want.items.get(index).map_or("", |item| item.label.as_str());
            assert!(distance(&item.label, label) <= 3, "{} ~ {label}", item.label);
        }
    }

    #[test]
    fn finds_no_date_because_the_photo_shows_none() {
        assert_eq!(GOT.receipt.date, None);
    }

    #[test]
    fn is_usable_and_returns_an_upright_jpeg_for_storage() {
        assert!(GOT.usable);
        assert_eq!(GOT.image[..3], [0xff, 0xd8, 0xff]);
        // Upright and not enlarged: the photo's own size.
        assert_eq!(
            splitti_ocr::image_dimensions(&GOT.image).expect("the stored image is readable"),
            (1152, 1510)
        );
    }
}

/// Receipt B: seven prices under orange marker.
mod receipt_b {
    use super::*;

    static GOT: LazyLock<Recognition> = LazyLock::new(|| recognize_photo("b"));

    #[test]
    fn finds_every_position_with_the_right_amount_in_order() {
        assert_eq!(amounts(&GOT.receipt), amounts(&expected("b")));
    }

    #[test]
    fn tells_deposit_from_articles() {
        let kinds = |receipt: &ParsedReceipt| receipt.items.iter().map(|item| item.kind).collect::<Vec<ItemKind>>();
        assert_eq!(kinds(&GOT.receipt), kinds(&expected("b")));
    }

    #[test]
    fn reads_total_tax_table_and_date() {
        let want = expected("b");
        assert_eq!(GOT.receipt.detected_total_cents, want.detected_total_cents);
        assert_eq!(GOT.receipt.tax_gross_cents, want.tax_gross_cents);
        assert_eq!(GOT.receipt.date, want.date);
        assert_eq!(GOT.checks.total_matches, Some(true));
    }
}

/// Receipt C: five prices boxed by hand.
mod receipt_c {
    use super::*;

    static GOT: LazyLock<Recognition> = LazyLock::new(|| recognize_photo("c"));

    // The typed-out template swaps two prices compared with the photo
    // (Teek.Türk.Apfel and K.Sandwichtoast VK). These are the amounts as the
    // photo shows them, top to bottom.
    const AMOUNTS_ON_PHOTO: [i64; 12] = [189, 175, 79, 249, 249, 119, 229, 425, 209, 564, 188, 154];

    #[test]
    fn finds_all_twelve_positions() {
        assert_eq!(GOT.receipt.items.len(), expected("c").items.len());
    }

    #[test]
    fn reads_the_amounts_only_prices_inside_a_hand_drawn_box_may_deviate() {
        let boxed_rows = [3, 4, 9, 10, 11];
        for (index, item) in GOT.receipt.items.iter().enumerate() {
            if boxed_rows.contains(&index) {
                continue;
            }
            assert_eq!(Some(&item.amount_cents), AMOUNTS_ON_PHOTO.get(index), "{}", item.label);
        }
        let right = GOT
            .receipt
            .items
            .iter()
            .enumerate()
            .filter(|(index, item)| Some(&item.amount_cents) == AMOUNTS_ON_PHOTO.get(*index))
            .count();
        assert!(right >= 11, "only {right} amounts are right");
    }

    #[test]
    fn reads_total_and_date_so_the_deviation_shows_up_in_the_sum_check() {
        let want = expected("c");
        assert_eq!(GOT.receipt.detected_total_cents, want.detected_total_cents);
        assert_eq!(GOT.receipt.date, want.date);
    }

    #[test]
    fn joins_quantity_and_weight_lines_with_their_articles() {
        let items = &GOT.receipt.items;
        assert_eq!((items[9].quantity, items[9].unit_price_cents), (Some(3), Some(188)));
        assert_eq!(items[11].weight_kg, Some(0.44));
    }
}

mod images_without_a_receipt {
    use super::*;

    #[test]
    fn reports_a_blank_image_as_not_usable_instead_of_failing() {
        let blank = image::RgbImage::from_pixel(600, 800, image::Rgb([255, 255, 255]));
        let mut png = std::io::Cursor::new(Vec::new());
        blank
            .write_to(&mut png, image::ImageFormat::Png)
            .expect("the blank image is encoded");
        let result = recognize_receipt(png.get_ref(), &config()).expect("the recognition runs");
        assert!(!result.usable);
        assert_eq!(result.receipt.items, []);
    }
}
