//! Choosing among readings and reading Tesseract's output. No Tesseract involved.

use splitti_ocr::{OcrWord, Reading, parse_tsv, pick_reading};

fn reading(text: &str, confidence: f64) -> Reading {
    Reading {
        text: text.to_owned(),
        confidence,
    }
}

fn picked_text(readings: &[Reading]) -> Option<String> {
    pick_reading(readings).map(|best| best.text)
}

mod pick_reading_fn {
    use super::*;

    #[test]
    fn has_no_answer_without_readings() {
        assert_eq!(pick_reading(&[]), None);
        assert_eq!(pick_reading(&[reading("   ", 90.0)]), None);
    }

    #[test]
    fn takes_the_reading_most_variants_agree_on() {
        let best = pick_reading(&[
            reading("Hauchgenuss vegan", 70.0),
            reading("Hauchcenuss vegan", 80.0),
            reading("Hauchgenuss vegan", 65.0),
        ]);
        assert_eq!(best, Some(reading("Hauchgenuss vegan", 70.0)));
    }

    #[test]
    fn takes_the_most_confident_reading_when_all_differ() {
        let best = picked_text(&[
            reading("KLÜ.Ncugat Pockets", 40.0),
            reading("KLC.Nougat Pockets", 85.0),
            reading("KL Nougat Pockets", 60.0),
        ]);
        assert_eq!(best.as_deref(), Some("KLC.Nougat Pockets"));
    }

    #[test]
    fn prefers_a_reading_shaped_like_a_price_over_a_slightly_more_confident_garbled_one() {
        let best = picked_text(&[reading("2,79 B", 60.0), reading("2,7/9 8", 75.0)]);
        assert_eq!(best.as_deref(), Some("2,79 B"));
    }

    #[test]
    fn knows_the_shape_of_quantity_and_weight_lines_too() {
        assert_eq!(
            picked_text(&[reading("3 * 1,00", 50.0), reading("3 # 100", 70.0)]).as_deref(),
            Some("3 * 1,00")
        );
        assert_eq!(
            picked_text(&[reading("0,440 kg", 50.0), reading("0,440 kg.", 70.0)]).as_deref(),
            Some("0,440 kg")
        );
    }

    #[test]
    fn does_not_let_the_shape_bonus_beat_two_agreeing_readings() {
        let best = picked_text(&[
            reading("1,79 B", 30.0),
            reading("1,19 B", 90.0),
            reading("1,19 B", 85.0),
        ]);
        assert_eq!(best.as_deref(), Some("1,19 B"));
    }

    #[test]
    fn treats_readings_that_differ_only_in_spacing_as_the_same() {
        let best = picked_text(&[
            reading("Salami  vegan", 50.0),
            reading("Salami vegan ", 50.0),
            reading("Salam1 vegan", 90.0),
        ]);
        assert_eq!(best.as_deref(), Some("Salami vegan"));
    }
}

mod parse_tsv_fn {
    use super::*;

    const HEADER: &str =
        "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext";

    #[test]
    fn returns_the_words_per_page_and_skips_the_structural_rows() {
        let tsv = [
            HEADER,
            "1\t1\t0\t0\t0\t0\t0\t0\t300\t64\t-1\t",
            "4\t1\t1\t1\t1\t0\t12\t12\t270\t40\t-1\t",
            "5\t1\t1\t1\t1\t1\t12\t12\t80\t40\t96.5\t2,79",
            "5\t1\t1\t1\t1\t2\t110\t12\t20\t40\t91.0\tB",
            "1\t2\t0\t0\t0\t0\t0\t0\t400\t64\t-1\t",
            "5\t2\t1\t1\t1\t1\t12\t14\t300\t38\t88.2\tSalami",
            "",
        ]
        .join("\n");
        let pages = parse_tsv(&tsv);
        assert_eq!(pages.keys().copied().collect::<Vec<_>>(), [1, 2]);
        assert_eq!(
            pages[&1],
            [
                OcrWord {
                    text: "2,79".to_owned(),
                    left: 12,
                    top: 12,
                    width: 80,
                    height: 40,
                    confidence: 96.5
                },
                OcrWord {
                    text: "B".to_owned(),
                    left: 110,
                    top: 12,
                    width: 20,
                    height: 40,
                    confidence: 91.0
                },
            ]
        );
        assert_eq!(pages[&2][0].text, "Salami");
    }

    #[test]
    fn skips_empty_words() {
        let tsv = [HEADER, "5\t1\t1\t1\t1\t1\t12\t12\t80\t40\t95\t ", ""].join("\n");
        assert_eq!(parse_tsv(&tsv).len(), 0);
    }
}
