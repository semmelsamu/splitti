//! Fragments become text lines. No Tesseract involved.

use splitti_ocr::{TextFragment, assemble_lines};

/// A fragment whose width follows from its text: 18 px per character.
fn fragment(text: &str, left: f64, cy: f64) -> TextFragment {
    fragment_of_width(text, left, cy, text.chars().count() as f64 * 18.0)
}

fn fragment_of_width(text: &str, left: f64, cy: f64, width: f64) -> TextFragment {
    TextFragment {
        text: text.to_owned(),
        confidence: 90.0,
        left,
        right: left + width,
        cx: left + width / 2.0,
        cy,
    }
}

fn texts(fragments: &[TextFragment]) -> Vec<String> {
    texts_with_slope(fragments, 0.0)
}

fn texts_with_slope(fragments: &[TextFragment], slope: f64) -> Vec<String> {
    assemble_lines(fragments, slope, 30.0)
        .into_iter()
        .map(|line| line.text)
        .collect()
}

#[test]
fn returns_nothing_for_nothing() {
    assert_eq!(assemble_lines(&[], 0.0, 30.0), []);
}

#[test]
fn puts_name_and_price_of_the_same_height_into_one_line_name_first() {
    let lines = texts(&[
        fragment("2,79 B", 880.0, 100.0),
        fragment("KLC.Nougat Pockets", 100.0, 102.0),
        fragment("0,95 A", 880.0, 150.0),
        fragment("KVeg.No Milk", 100.0, 151.0),
    ]);
    assert_eq!(lines, ["KLC.Nougat Pockets 2,79 B", "KVeg.No Milk 0,95 A"]);
}

#[test]
fn orders_the_lines_from_top_to_bottom_regardless_of_input_order() {
    let lines = texts(&[
        fragment("Summe", 100.0, 500.0),
        fragment("Preis EUR", 800.0, 50.0),
        fragment("Salami vegan", 100.0, 300.0),
    ]);
    assert_eq!(lines, ["Preis EUR", "Salami vegan", "Summe"]);
}

#[test]
fn follows_the_tilt_of_the_page_the_right_column_sits_lower_on_a_falling_line() {
    // Lines fall 5 px per 100 px; the price is 40 px lower than the name of its line
    // and thereby closer to the name of the next line (pitch 50 px).
    let slope = 0.05;
    let lines = texts_with_slope(
        &[
            fragment_of_width("Brot", 100.0, 100.0, 100.0),
            fragment_of_width("1,00 B", 900.0, 140.0, 100.0),
            fragment_of_width("Butter", 100.0, 150.0, 100.0),
            fragment_of_width("2,00 B", 900.0, 190.0, 100.0),
        ],
        slope,
    );
    assert_eq!(lines, ["Brot 1,00 B", "Butter 2,00 B"]);
}

#[test]
fn does_not_give_the_price_of_a_quantity_line_to_the_name_above_it_warped_receipt_a() {
    // Positions measured on test receipt A: the price column sits about 15 px
    // higher than the left column, and a name-only line lies in between.
    let lines = texts_with_slope(
        &[
            fragment_of_width("Barilla Girandole", 110.0, 262.0, 390.0),
            fragment_of_width("3 * 1,00", 140.0, 315.0, 170.0),
            fragment_of_width("3,00 B", 890.0, 298.0, 140.0),
            fragment_of_width("Hauchgenuss vegan", 115.0, 375.0, 385.0),
            fragment_of_width("2 * 1,00", 136.0, 415.0, 185.0),
            fragment_of_width("2,00 B", 890.0, 403.0, 140.0),
            fragment_of_width("Salami vegan", 110.0, 470.0, 280.0),
            fragment_of_width("1,00 B", 894.0, 458.0, 140.0),
        ],
        -0.02,
    );
    assert_eq!(
        lines,
        [
            "Barilla Girandole",
            "3 * 1,00 3,00 B",
            "Hauchgenuss vegan",
            "2 * 1,00 2,00 B",
            "Salami vegan 1,00 B"
        ]
    );
}

#[test]
fn keeps_fragments_apart_that_share_horizontal_space_however_close_their_height() {
    let lines = texts(&[
        fragment("Zeile eins", 100.0, 100.0),
        fragment("Zeile zwei", 120.0, 110.0),
    ]);
    assert_eq!(lines, ["Zeile eins", "Zeile zwei"]);
}

#[test]
fn joins_the_columns_of_a_table_row() {
    let lines = texts(&[
        fragment("A 19,00%", 90.0, 600.0),
        fragment("0,95", 420.0, 598.0),
        fragment("0,80", 650.0, 601.0),
        fragment("0,15", 890.0, 599.0),
    ]);
    assert_eq!(lines, ["A 19,00% 0,95 0,80 0,15"]);
}

#[test]
fn glues_the_halves_of_a_split_word_together_without_a_blank() {
    let lines = texts(&[
        fragment_of_width("KLC.Käs", 100.0, 100.0, 126.0),
        fragment_of_width("eaufschnitt", 232.0, 101.0, 198.0), // 6 px after the first half: a letter gap
        fragment("1,89 B", 880.0, 99.0),
    ]);
    assert_eq!(lines, ["KLC.Käseaufschnitt 1,89 B"]);
}

#[test]
fn separates_words_that_are_a_blank_apart() {
    let lines = texts(&[
        fragment_of_width("Paul.", 100.0, 100.0, 90.0),
        fragment_of_width("Spezi Zero", 212.0, 100.0, 180.0),
    ]);
    assert_eq!(lines, ["Paul. Spezi Zero"]);
}
