//! Finding text fragments on a synthetic ink mask. No Tesseract involved.

use splitti_ocr::{Component, Segmentation, find_components, group_fragments};

/// A blank ink mask to draw synthetic "print" on.
struct Canvas {
    ink: Vec<u8>,
    width: usize,
    height: usize,
}

/// Letter boxes of a drawn word: size, gap between letters, and how far each letter sits below the one before.
#[derive(Clone, Copy)]
struct Letters {
    w: usize,
    h: usize,
    gap: usize,
    drop: f64,
}

impl Default for Letters {
    fn default() -> Self {
        Self {
            w: 12,
            h: 20,
            gap: 4,
            drop: 0.0,
        }
    }
}

fn canvas(width: usize, height: usize) -> Canvas {
    Canvas {
        ink: vec![0; width * height],
        width,
        height,
    }
}

impl Canvas {
    fn rect(&mut self, x: usize, y: usize, w: usize, h: usize) {
        for row in y..y + h {
            self.ink[row * self.width + x..row * self.width + x + w].fill(1);
        }
    }

    /// Draws `count` letter-sized boxes on a line; returns the x after the last one.
    fn word(&mut self, x: usize, y: usize, count: usize) -> usize {
        self.word_of(x, y, count, Letters::default())
    }

    fn word_of(&mut self, x: usize, y: usize, count: usize, Letters { w, h, gap, drop }: Letters) -> usize {
        for i in 0..count {
            self.rect(x + i * (w + gap), y + (i as f64 * drop).round() as usize, w, h);
        }
        x + count * (w + gap) - gap
    }

    fn components(&self) -> Vec<Component> {
        find_components(&self.ink, self.width, self.height)
    }

    fn segment(&self) -> Segmentation {
        group_fragments(&self.components())
    }
}

fn letter_counts(segmentation: &Segmentation) -> Vec<usize> {
    segmentation
        .fragments
        .iter()
        .map(|fragment| fragment.letters.len())
        .collect()
}

fn close_to(actual: f64, expected: f64) -> bool {
    // Two decimal places, like `toBeCloseTo(expected, 2)`.
    (actual - expected).abs() < 0.005
}

mod find_components_fn {
    use super::*;

    #[test]
    fn finds_separate_blobs_with_their_bounding_box_and_area() {
        let mut c = canvas(100, 60);
        c.rect(10, 10, 12, 20);
        c.rect(40, 12, 5, 8);
        assert_eq!(
            c.components(),
            [
                Component {
                    left: 10,
                    top: 10,
                    right: 22,
                    bottom: 30,
                    area: 240
                },
                Component {
                    left: 40,
                    top: 12,
                    right: 45,
                    bottom: 20,
                    area: 40
                },
            ]
        );
    }

    #[test]
    fn joins_pixels_that_touch_only_at_a_corner() {
        let mut c = canvas(40, 40);
        c.rect(10, 10, 4, 4);
        c.rect(14, 14, 4, 4);
        assert_eq!(c.components().len(), 1);
    }

    #[test]
    fn drops_specks_of_a_few_pixels() {
        let mut c = canvas(40, 40);
        c.rect(10, 10, 2, 2);
        assert_eq!(c.components(), []);
    }
}

mod group_fragments_fn {
    use super::*;

    #[test]
    fn finds_nothing_on_an_empty_page() {
        assert_eq!(
            canvas(200, 100).segment(),
            Segmentation {
                fragments: vec![],
                letter_height: 0.0,
                slope: 0.0
            }
        );
    }

    #[test]
    fn groups_the_letters_of_each_line_into_one_fragment() {
        let mut c = canvas(400, 200);
        c.word(20, 20, 8);
        c.word(20, 60, 6);
        let segmentation = c.segment();
        assert_eq!(segmentation.letter_height, 20.0);
        assert_eq!(letter_counts(&segmentation), [8, 6]);
        let first = &segmentation.fragments[0];
        assert_eq!(
            (first.left, first.top, first.right, first.bottom, first.cy),
            (20, 20, 144, 40, 30.0)
        );
        assert_eq!(segmentation.fragments[1].cy, 70.0);
    }

    #[test]
    fn keeps_the_name_and_the_price_column_of_a_line_apart() {
        let mut c = canvas(600, 120);
        c.word(20, 20, 10);
        c.word(480, 20, 4);
        c.word(20, 60, 10);
        let Segmentation { fragments, .. } = c.segment();
        assert_eq!(fragments.len(), 3);
        let mut top_line = fragments[..2].to_vec();
        top_line.sort_by_key(|fragment| fragment.left);
        let (name, price) = (&top_line[0], &top_line[1]);
        assert!(name.right < price.left);
        assert_eq!(name.cy, price.cy);
    }

    #[test]
    fn joins_words_separated_by_a_single_blank_but_not_by_a_wide_gap() {
        let mut c = canvas(600, 120);
        let end = c.word(20, 20, 5);
        c.word(end + 16, 20, 5); // one blank: a letter cell wide
        c.word(20, 60, 12);
        assert_eq!(letter_counts(&c.segment()), [10, 12]);
    }

    #[test]
    fn measures_the_tilt_of_a_line_from_its_letters() {
        let mut c = canvas(600, 200);
        // Every letter sits one pixel lower than the one before: 1 px per 16 px.
        c.word_of(
            20,
            20,
            20,
            Letters {
                drop: 1.0,
                ..Letters::default()
            },
        );
        c.word_of(
            20,
            120,
            20,
            Letters {
                drop: 1.0,
                ..Letters::default()
            },
        );
        let Segmentation { fragments, slope, .. } = c.segment();
        assert_eq!(fragments.len(), 2);
        assert!(close_to(fragments[0].slope, 1.0 / 16.0), "{}", fragments[0].slope);
        assert!(close_to(slope, 1.0 / 16.0), "{slope}");
    }

    #[test]
    fn gives_a_short_fragment_the_prevailing_tilt_of_the_page() {
        let mut c = canvas(700, 200);
        c.word_of(
            20,
            20,
            20,
            Letters {
                drop: 1.0,
                ..Letters::default()
            },
        );
        c.word_of(
            20,
            120,
            20,
            Letters {
                drop: 1.0,
                ..Letters::default()
            },
        );
        c.word(560, 60, 3); // too short to tell its own tilt
        let Segmentation { fragments, .. } = c.segment();
        let short = fragments
            .iter()
            .find(|fragment| fragment.letters.len() == 3)
            .expect("the short fragment is found");
        assert!(close_to(short.slope, 1.0 / 16.0), "{}", short.slope);
    }

    #[test]
    fn lets_a_small_sign_between_letters_connect_them_as_in_3_times_1_00() {
        let mut c = canvas(400, 160);
        // Monospace cells of 13 px for 20 px letters, as on the receipts:
        // "3" in cell 0, "*" in cell 2, "1,00" from cell 4.
        c.rect(20, 20, 12, 20);
        c.rect(49, 26, 7, 7); // the "*", at mid-height
        c.word_of(
            72,
            20,
            4,
            Letters {
                gap: 1,
                ..Letters::default()
            },
        );
        c.word(20, 80, 12); // enough letters elsewhere to know the letter size
        let Segmentation { fragments, .. } = c.segment();
        let quantity = fragments
            .iter()
            .find(|fragment| fragment.top == 20)
            .expect("the quantity line is found");
        assert_eq!(quantity.letters.len(), 5);
        assert_eq!(
            quantity
                .marks
                .iter()
                .map(|mark| (mark.left, mark.top))
                .collect::<Vec<_>>(),
            [(49, 26)]
        );
    }

    #[test]
    fn collects_commas_and_dots_as_marks_of_the_fragment() {
        let mut c = canvas(400, 160);
        c.word(20, 20, 4);
        c.rect(33, 38, 2, 6); // a comma below the baseline, in the gap between two letters
        c.word(20, 80, 12);
        let Segmentation { fragments, .. } = c.segment();
        let line = fragments
            .iter()
            .find(|fragment| fragment.top == 20)
            .expect("the line is found");
        assert_eq!(line.marks.len(), 1);
    }

    #[test]
    fn extends_the_fragment_to_the_pieces_of_a_broken_letter_at_its_end() {
        let mut c = canvas(400, 160);
        let end = c.word(20, 20, 4);
        // What is left of a faint tax code one blank further right: two crumbs.
        c.rect(end + 16, 22, 8, 6);
        c.rect(end + 18, 32, 8, 6);
        c.word(20, 80, 12);
        let Segmentation { fragments, .. } = c.segment();
        let price = fragments
            .iter()
            .find(|fragment| fragment.top == 20)
            .expect("the price is found");
        assert_eq!(price.letters.len(), 4);
        assert_eq!(price.marks.len(), 2);
        assert_eq!(price.right, end as i32 + 26);
    }

    #[test]
    fn ignores_a_single_blob_and_anything_far_larger_than_a_letter() {
        let mut c = canvas(600, 300);
        c.word(20, 20, 12);
        c.rect(300, 100, 12, 20); // a lone blob: a speck or a crease, not text
        c.rect(20, 150, 500, 120); // a shadow or a stain
        let Segmentation { fragments, .. } = c.segment();
        assert_eq!(fragments.len(), 1);
        assert_eq!(fragments[0].letters.len(), 12);
    }

    #[test]
    fn keeps_the_double_height_total_apart_from_ordinary_text_beside_it() {
        let mut c = canvas(700, 200);
        c.word(20, 20, 12);
        c.word_of(
            20,
            80,
            5,
            Letters {
                w: 14,
                h: 22,
                ..Letters::default()
            },
        ); // "Summe" in ordinary size
        c.word_of(
            400,
            70,
            4,
            Letters {
                w: 26,
                h: 46,
                ..Letters::default()
            },
        ); // "11,63" in double height
        let Segmentation { fragments, .. } = c.segment();
        let big = fragments
            .iter()
            .find(|fragment| fragment.letter_height == 46.0)
            .expect("the total is found");
        assert_eq!(big.letters.len(), 4);
        assert_eq!(fragments.len(), 3);
    }

    #[test]
    fn reunites_a_word_that_fell_apart_where_the_print_is_faint() {
        let mut c = canvas(600, 160);
        let end = c.word(20, 20, 4);
        // Two faint letters: only crumbs of them made it into the ink mask.
        c.rect(end + 6, 28, 5, 6);
        c.rect(end + 22, 30, 5, 6);
        c.word(end + 36, 20, 6);
        c.word(20, 80, 12);
        let Segmentation { fragments, .. } = c.segment();
        let word = fragments
            .iter()
            .find(|fragment| fragment.top == 20)
            .expect("the word is found");
        assert_eq!(word.letters.len(), 10);
        assert_eq!(fragments.len(), 2);
    }

    #[test]
    fn drops_a_blob_fused_with_a_crease_from_the_letters_but_keeps_it_visible_as_a_mark() {
        let mut c = canvas(600, 200);
        c.word(20, 60, 6);
        c.rect(20 + 6 * 16, 30, 12, 50); // letter plus crease shadow: 2.5 times as tall
        c.word(20, 120, 12);
        let Segmentation { fragments, .. } = c.segment();
        let line = fragments
            .iter()
            .find(|fragment| fragment.top == 60)
            .expect("the line is found");
        assert_eq!(line.letters.len(), 6);
        assert!(line.letters.iter().all(|letter| letter.bottom - letter.top == 20));
    }
}
