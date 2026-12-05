//! The Kaufland rule set on typed-out and invented receipts. No Tesseract involved.

use std::collections::BTreeMap;
use std::path::PathBuf;

use splitti_ocr::{
    ItemKind, ParsedItem, ParsedReceipt, ReceiptChecks, check_receipt, parse_kaufland_receipt, spread_discount,
};

fn fixture(file: &str) -> String {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/fixtures/receipts")
        .join(file);
    std::fs::read_to_string(&path).unwrap_or_else(|error| panic!("{}: {error}", path.display()))
}

fn template_lines(name: &str) -> Vec<String> {
    fixture(&format!("kaufland-{name}.txt"))
        .split('\n')
        .map(str::to_owned)
        .collect()
}

fn expected_json(name: &str) -> serde_json::Value {
    serde_json::from_str(&fixture(&format!("kaufland-{name}.expected.json"))).expect("the expected result is JSON")
}

fn expected(name: &str) -> ParsedReceipt {
    serde_json::from_value(expected_json(name)).expect("the expected result has the shape of a parsed receipt")
}

/// Parses an invented receipt: the lines between "Preis EUR" and the footer.
fn parse_block(article_lines: &[&str], footer: &[&str]) -> ParsedReceipt {
    let lines: Vec<&str> = ["Preis EUR"]
        .iter()
        .chain(article_lines)
        .chain(footer)
        .copied()
        .collect();
    parse_kaufland_receipt(&lines)
}

fn sum(items: &[ParsedItem]) -> i64 {
    items.iter().map(|item| item.amount_cents).sum()
}

fn amounts(items: &[ParsedItem]) -> Vec<i64> {
    items.iter().map(|item| item.amount_cents).collect()
}

fn labels(items: &[ParsedItem]) -> Vec<&str> {
    items.iter().map(|item| item.label.as_str()).collect()
}

fn labels_and_amounts(items: &[ParsedItem]) -> Vec<(&str, i64)> {
    items
        .iter()
        .map(|item| (item.label.as_str(), item.amount_cents))
        .collect()
}

fn item(label: &str, amount_cents: i64, kind: ItemKind) -> ParsedItem {
    ParsedItem::new(label, amount_cents, kind)
}

fn taxed(label: &str, amount_cents: i64, kind: ItemKind, tax_code: char) -> ParsedItem {
    ParsedItem {
        tax_code: Some(tax_code),
        ..item(label, amount_cents, kind)
    }
}

fn tax_table(rows: &[(char, i64)]) -> BTreeMap<char, i64> {
    rows.iter().copied().collect()
}

/// The date line is printed below the part that was typed out (the templates end
/// at the tax table); it is added here the way the photo shows it.
fn date_line_on_photo(name: &str) -> Option<&'static str> {
    match name {
        "b" => Some("Datum 27.10.26"),
        "c" => Some("Datum 09.11.26"),
        _ => None,
    }
}

/// Kaufland parser on the three typed-out test receipts.
macro_rules! typed_out_receipt {
    ($module:ident, $name:literal) => {
        mod $module {
            use super::*;

            fn got() -> ParsedReceipt {
                parse_kaufland_receipt(&template_lines($name))
            }

            #[test]
            fn yields_exactly_the_expected_positions() {
                assert_eq!(got().items, expected($name).items);
                // Field by field as written to JSON: no key more, no key less.
                assert_eq!(
                    serde_json::to_value(got().items).unwrap(),
                    expected_json($name)["items"]
                );
            }

            #[test]
            fn reads_the_receipt_total() {
                assert_eq!(got().detected_total_cents, expected($name).detected_total_cents);
            }

            #[test]
            fn reads_the_gross_amounts_of_the_tax_table() {
                assert_eq!(got().tax_gross_cents, expected($name).tax_gross_cents);
                assert_eq!(
                    serde_json::to_value(got().tax_gross_cents).unwrap(),
                    expected_json($name)["taxGrossCents"]
                );
            }

            #[test]
            fn names_the_merchant() {
                assert_eq!(got().merchant, expected($name).merchant);
            }

            #[test]
            fn passes_both_checks_positions_add_up_to_the_total_and_match_the_tax_table() {
                let want = expected($name);
                assert_eq!(
                    check_receipt(&got()),
                    ReceiptChecks {
                        items_sum_cents: want.detected_total_cents.expect("the template has a total"),
                        total_matches: Some(true),
                        tax_table_matches: Some(true),
                    }
                );
            }

            #[test]
            fn reads_the_date_where_the_receipt_shows_one() {
                let mut lines = template_lines($name);
                if let Some(date_line) = date_line_on_photo($name) {
                    lines.push(date_line.to_owned());
                }
                assert_eq!(parse_kaufland_receipt(&lines).date, expected($name).date);
            }

            #[test]
            fn the_whole_result_serialises_to_the_expected_json() {
                // Everything but the date, which the typed-out part does not contain.
                let mut got = serde_json::to_value(got()).unwrap();
                got["date"] = expected_json($name)["date"].clone();
                assert_eq!(got, expected_json($name));
            }
        }
    };
}

typed_out_receipt!(kaufland_a, "a");
typed_out_receipt!(kaufland_b, "b");
typed_out_receipt!(kaufland_c, "c");

#[test]
fn has_no_date_when_the_typed_out_part_ends_before_the_date_line() {
    assert_eq!(parse_kaufland_receipt(&template_lines("b")).date, None);
}

mod special_lines {
    use super::*;

    #[test]
    fn joins_a_quantity_line_with_the_name_above_it() {
        let ParsedReceipt { items, .. } = parse_block(&["Barilla Girandole", "3 * 1,00 3,00 B"], &[]);
        assert_eq!(
            items,
            [ParsedItem {
                quantity: Some(3),
                unit_price_cents: Some(100),
                ..taxed("Barilla Girandole", 300, ItemKind::Item, 'B')
            }]
        );
    }

    #[test]
    fn joins_a_weight_line_with_the_name_above_it() {
        let ParsedReceipt { items, .. } = parse_block(&["Äpfel Pink Lady kg", "0,440 kg 1,54 B"], &[]);
        assert_eq!(
            items,
            [ParsedItem {
                weight_kg: Some(0.44),
                ..taxed("Äpfel Pink Lady kg", 154, ItemKind::Item, 'B')
            }]
        );
    }

    #[test]
    fn marks_deposit_as_its_own_kind_with_and_without_quantity() {
        let ParsedReceipt { items, .. } = parse_block(
            &[
                "Paul. Spezi Zero 0,95 A",
                "Pfandartikel 0,25 A",
                "Pfandartikel 2 * 0,25 0,50 A",
            ],
            &[],
        );
        let seen: Vec<(&str, ItemKind, i64)> = items
            .iter()
            .map(|item| (item.label.as_str(), item.kind, item.amount_cents))
            .collect();
        assert_eq!(
            seen,
            [
                ("Paul. Spezi Zero", ItemKind::Item, 95),
                ("Pfandartikel", ItemKind::Deposit, 25),
                ("Pfandartikel", ItemKind::Deposit, 50),
            ]
        );
        assert_eq!((items[2].quantity, items[2].unit_price_cents), (Some(2), Some(25)));
    }

    #[test]
    fn does_not_mistake_numbers_inside_a_name_for_the_price() {
        let ParsedReceipt { items, .. } = parse_block(
            &[
                "Kartoffeln 2,5kg 3,79 B",
                "KLC TaTü 4lg 15x10 1,75 A",
                "Gelbstecker 10 st. 5,79 A",
            ],
            &[],
        );
        assert_eq!(
            labels_and_amounts(&items),
            [
                ("Kartoffeln 2,5kg", 379),
                ("KLC TaTü 4lg 15x10", 175),
                ("Gelbstecker 10 st.", 579)
            ]
        );
        assert!(items.iter().all(|item| item.quantity.is_none()));
    }

    #[test]
    fn drops_everything_below_the_total_payment_tax_table_card_data_loyalty_points() {
        let receipt = parse_block(
            &["Salami vegan 1,00 B"],
            &[
                "Summe 1,00",
                "Kartenzahlung 1,00",
                "Steuer % Brutto Netto Steuer",
                "B 7,00% 1,00 0,93 0,07",
                "Kartenzahlung",
                "-K-U-N-D-E-N-B-E-L-E-G-",
                "Kaufland DE 6310",
                "Kaufland Card Punkte 12",
                "EUR 1,00",
            ],
        );
        assert_eq!(receipt.items.len(), 1);
        assert_eq!(receipt.detected_total_cents, Some(100));
        assert_eq!(receipt.tax_gross_cents, tax_table(&[('B', 100)]));
    }

    #[test]
    fn ignores_the_receipt_head_above_preis_eur() {
        let receipt = parse_kaufland_receipt(&[
            "Kaufland",
            "Musterstraße 1 2,50 B",
            "DE187842010",
            "Preis EUR",
            "Salami vegan 1,00 B",
            "Summe 1,00",
        ]);
        assert_eq!(labels(&receipt.items), ["Salami vegan"]);
    }
}

/// The plan has no real receipt with a discount line, so these templates are invented.
mod discounts_invented_templates {
    use super::*;

    #[test]
    fn a_discount_directly_below_an_article_reduces_that_article() {
        let receipt = parse_block(
            &["Bio Bananen 1,99 B", "Rabatt 30% -0,60 B", "Salami vegan 1,00 B"],
            &["Summe 2,39"],
        );
        assert_eq!(
            receipt.items,
            [
                taxed("Bio Bananen", 139, ItemKind::Item, 'B'),
                taxed("Salami vegan", 100, ItemKind::Item, 'B')
            ]
        );
        assert_eq!(check_receipt(&receipt).total_matches, Some(true));
    }

    #[test]
    fn accepts_the_minus_sign_behind_the_amount() {
        let ParsedReceipt { items, .. } = parse_block(&["Bio Bananen 1,99 B", "Preisvorteil 0,60- B"], &[]);
        assert_eq!(items[0].amount_cents, 139);
    }

    #[test]
    fn applies_several_discount_lines_to_the_same_article() {
        let ParsedReceipt { items, .. } = parse_block(&["Käse 4,00 B", "Rabatt -0,50 B", "Coupon -1,00 B"], &[]);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].amount_cents, 250);
    }

    #[test]
    fn reduces_the_total_price_of_a_quantity_line() {
        let ParsedReceipt { items, .. } = parse_block(&["Barilla Girandole", "3 * 1,00 3,00 B", "Rabatt -0,30 B"], &[]);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].label, "Barilla Girandole");
        assert_eq!(items[0].amount_cents, 270);
        assert_eq!(items[0].quantity, Some(3));
    }

    #[test]
    fn spreads_a_discount_on_the_whole_purchase_over_all_positions_by_price() {
        let receipt = parse_block(
            &[
                "Wein 6,00 A",
                "Brot 3,00 B",
                "Butter 1,00 B",
                "Zwischensumme 10,00",
                "10% Rabatt -1,00",
            ],
            &["Summe 9,00"],
        );
        assert_eq!(amounts(&receipt.items), [540, 270, 90]);
        assert_eq!(check_receipt(&receipt).total_matches, Some(true));
    }

    #[test]
    fn recognizes_a_whole_purchase_discount_by_its_wording_without_a_subtotal_line() {
        let ParsedReceipt { items, .. } = parse_block(&["Wein 6,00 A", "Brot 4,00 B", "Rabatt auf Einkauf -2,00"], &[]);
        assert_eq!(amounts(&items), [480, 320]);
    }

    #[test]
    fn keeps_the_sum_exact_when_the_spread_does_not_divide_evenly() {
        let receipt = parse_block(
            &["A 0,99 B", "B 0,99 B", "C 0,99 B", "Zwischensumme 2,97", "Rabatt -1,00"],
            &["Summe 1,97"],
        );
        assert_eq!(sum(&receipt.items), 197);
        // 33,33 cents each; the leftover cent goes to the first position.
        assert_eq!(amounts(&receipt.items), [65, 66, 66]);
    }

    #[test]
    fn keeps_a_discount_as_its_own_position_when_it_would_turn_the_article_negative() {
        let ParsedReceipt { items, .. } = parse_block(&["Brötchen 0,30 B", "Gutschein -1,00 B"], &[]);
        assert_eq!(
            items,
            [
                taxed("Brötchen", 30, ItemKind::Item, 'B'),
                taxed("Gutschein", -100, ItemKind::Discount, 'B')
            ]
        );
    }

    #[test]
    fn treats_returned_deposit_as_a_position_not_as_a_discount_on_the_article_above() {
        let ParsedReceipt { items, .. } = parse_block(&["Wasser 0,49 A", "Leergut -1,50 A"], &[]);
        assert_eq!(
            items,
            [
                taxed("Wasser", 49, ItemKind::Item, 'A'),
                taxed("Leergut", -150, ItemKind::Deposit, 'A')
            ]
        );
    }
}

mod spread_discount_fn {
    use super::*;

    fn priced(amount_cents: i64) -> ParsedItem {
        item("x", amount_cents, ItemKind::Item)
    }

    #[test]
    fn always_removes_exactly_the_discount() {
        for discount in [1, 7, 50, 99, 333] {
            let mut items = [priced(279), priced(95), priced(300), priced(189), priced(1)];
            let before = sum(&items);
            spread_discount(&mut items, discount);
            assert_eq!(sum(&items), before - discount);
        }
    }

    #[test]
    fn leaves_positions_with_a_negative_amount_alone() {
        let mut items = [priced(1000), priced(-150)];
        spread_discount(&mut items, 100);
        assert_eq!(amounts(&items), [900, -150]);
    }
}

mod tolerance_for_ocr_slips {
    use super::*;

    #[test]
    fn reads_a_dot_as_decimal_separator_and_lookalikes_of_the_tax_code() {
        let ParsedReceipt { items, .. } = parse_block(
            &[
                "Tradizion.Margher. 1.79 8",
                "Kartoffeln 2,5Kg 3,796",
                "KLC Vollwaschm. 4,25 *",
                "Barilla Pesto Ros.",
                "3 + 1,88 5,64 B7",
            ],
            &[],
        );
        let seen: Vec<(&str, i64, Option<char>)> = items
            .iter()
            .map(|i| (i.label.as_str(), i.amount_cents, i.tax_code))
            .collect();
        assert_eq!(
            seen,
            [
                ("Tradizion.Margher.", 179, Some('B')),
                ("Kartoffeln 2,5Kg", 379, Some('B')),
                ("KLC Vollwaschm.", 425, Some('A')),
                ("Barilla Pesto Ros.", 564, Some('B')),
            ]
        );
        assert_eq!((items[3].quantity, items[3].unit_price_cents), (Some(3), Some(188)));
    }

    #[test]
    fn tidies_names_blank_before_a_full_stop_comma_for_full_stop_stray_characters_at_the_end() {
        let ParsedReceipt { items, .. } = parse_block(
            &[
                "Ofenfr .Rucolapesto 1,79 B",
                "Taek ,Strawb .Chees/ 2,49 B",
                "Rotbusch Sahne-Ka, 2,49 B",
                "Kartoffeln 2,5Kg 3,79 B",
                "Paul. Spezi Zero 0,95 A",
            ],
            &[],
        );
        assert_eq!(
            labels(&items),
            [
                "Ofenfr.Rucolapesto",
                "Taek.Strawb.Chees",
                "Rotbusch Sahne-Ka.",
                "Kartoffeln 2,5Kg",
                "Paul. Spezi Zero"
            ]
        );
    }

    #[test]
    fn strips_stray_characters_in_front_of_a_name() {
        let ParsedReceipt { items, .. } = parse_block(&["/ Pfandartikel 2 * 0,25 0,50 A", ">KVeg.No Milk 0,95 A"], &[]);
        let seen: Vec<(&str, ItemKind)> = items.iter().map(|i| (i.label.as_str(), i.kind)).collect();
        assert_eq!(
            seen,
            [("Pfandartikel", ItemKind::Deposit), ("KVeg.No Milk", ItemKind::Item)]
        );
    }

    #[test]
    fn accepts_a_price_without_a_readable_tax_code() {
        let receipt = parse_block(&["KLC.Backpapier 0,79"], &["Summe 0,79"]);
        assert_eq!(receipt.items, [item("KLC.Backpapier", 79, ItemKind::Item)]);
        // Without tax codes the tax table cannot be compared.
        assert_eq!(check_receipt(&receipt).tax_table_matches, None);
    }

    #[test]
    fn keeps_an_article_whose_price_is_unreadable_marked_for_review() {
        let ParsedReceipt { items, .. } = parse_block(&["Kveg. Tofu Natur 2,2", "Gelbstecker 10 St. 5,79 A"], &[]);
        assert_eq!(
            items,
            [
                // The remains of the price are not part of the name.
                ParsedItem {
                    needs_review: true,
                    ..item("Kveg. Tofu Natur", 0, ItemKind::Item)
                },
                taxed("Gelbstecker 10 St.", 579, ItemKind::Item, 'A'),
            ]
        );
    }

    #[test]
    fn fills_in_the_one_unreadable_price_from_the_receipt_total_and_keeps_it_marked() {
        let receipt = parse_block(
            &[
                "Ofenfr.Rucolapesto 1,79 B",
                "Tradizion.Margher. \\',798",
                "Paul. Spezi Zero 0,95 A",
            ],
            &["Summe 4,53"],
        );
        assert_eq!(
            receipt.items[1],
            ParsedItem {
                needs_review: true,
                ..item("Tradizion.Margher.", 179, ItemKind::Item)
            }
        );
        assert_eq!(check_receipt(&receipt).total_matches, Some(true));
    }

    #[test]
    fn does_not_guess_when_more_than_one_price_is_unreadable() {
        let receipt = parse_block(&["Brot", "Butter", "Salami vegan 1,00 B"], &["Summe 4,00"]);
        assert_eq!(amounts(&receipt.items), [0, 0, 100]);
    }

    #[test]
    fn corrects_a_misread_total_of_a_quantity_line_with_the_help_of_the_receipt_total() {
        let receipt = parse_block(
            &["Paul. Spezi Zero 0,95 A", "Pfandartikel 2 * 0,25 1,50 A"],
            &["Summe 1,45"],
        );
        assert_eq!(
            receipt.items[1],
            ParsedItem {
                quantity: Some(2),
                unit_price_cents: Some(25),
                ..taxed("Pfandartikel", 50, ItemKind::Deposit, 'A')
            }
        );
    }

    #[test]
    fn corrects_a_misread_total_of_a_quantity_line_with_the_help_of_the_tax_table() {
        let receipt = parse_block(
            &["Paul. Spezi Zero 0,95 A", "Pfandartikel 2 * 0,25 1,50 A", "Brot 9,99 B"],
            &["Steuer % Brutto Netto Steuer", "A 19,00% 1,45 1,22 0,23"],
        );
        assert_eq!(receipt.items[1].amount_cents, 50);
    }

    #[test]
    fn marks_a_quantity_line_whose_numbers_disagree_when_nothing_can_decide() {
        let receipt = parse_block(&["Pfandartikel 2 * 0,25 1,50 A"], &[]);
        assert_eq!(receipt.items[0].amount_cents, 150);
        assert!(receipt.items[0].needs_review);
    }

    #[test]
    fn reads_a_price_whose_comma_was_lost_if_the_tax_code_follows() {
        let ParsedReceipt { items, .. } = parse_block(&["Ofenfr.Rucolapesto 179 B", "Gelbstecker 10 St. 1050 A"], &[]);
        assert_eq!(
            labels_and_amounts(&items),
            [("Ofenfr.Rucolapesto", 179), ("Gelbstecker 10 St.", 1050)]
        );
    }

    #[test]
    fn recognizes_the_total_line_when_ocr_garbles_the_word_summe() {
        for word in ["Sunne", "Sume", "SUME", "Sullme", "Sumne"] {
            let total_line = format!("{word} 1,00");
            let receipt = parse_block(&["Salami vegan 1,00 B"], &[&total_line, "Kartenzahlung 1,00"]);
            assert_eq!(receipt.items.len(), 1, "{word}");
            assert_eq!(receipt.detected_total_cents, Some(100), "{word}");
        }
    }

    #[test]
    fn does_not_take_an_article_starting_like_summe_for_the_total() {
        let ParsedReceipt { items, .. } = parse_block(&["Sahne 0,99 B", "Suppe 1,49 B", "Salami vegan 1,00 B"], &[]);
        assert_eq!(labels(&items), ["Sahne", "Suppe", "Salami vegan"]);
    }

    #[test]
    fn computes_the_total_of_a_quantity_line_when_the_total_is_missing() {
        let ParsedReceipt { items, .. } = parse_block(&["Barilla Girandole", "3 * 1,00", "Salami vegan 1,00 B"], &[]);
        assert_eq!(items[0].label, "Barilla Girandole");
        assert_eq!(items[0].amount_cents, 300);
        assert_eq!(items[0].quantity, Some(3));
        assert_eq!(items[1].label, "Salami vegan");
        assert_eq!(items[1].amount_cents, 100);
    }

    #[test]
    fn joins_a_total_that_was_split_off_below_its_quantity_line() {
        let ParsedReceipt { items, .. } =
            parse_block(&["Barilla Girandole", "3 * 1,00", "3,00 B", "Salami vegan 1,00 B"], &[]);
        assert_eq!(items.len(), 2);
        assert_eq!(
            items[0],
            ParsedItem {
                quantity: Some(3),
                unit_price_cents: Some(100),
                ..taxed("Barilla Girandole", 300, ItemKind::Item, 'B')
            }
        );
    }

    #[test]
    fn does_not_take_6_x_1_50_in_a_name_for_a_quantity_when_the_arithmetic_disagrees() {
        let ParsedReceipt { items, .. } = parse_block(&["Wasser 6 x 1,50 4,99 A"], &[]);
        assert_eq!(items, [taxed("Wasser 6 x 1,50", 499, ItemKind::Item, 'A')]);
    }

    #[test]
    fn does_not_take_a_volume_in_a_name_for_a_price() {
        let ParsedReceipt { items, .. } = parse_block(&["Coca Cola 1,25 l", "2 * 1,19 2,38 A"], &[]);
        assert_eq!(
            items,
            [ParsedItem {
                quantity: Some(2),
                unit_price_cents: Some(119),
                ..taxed("Coca Cola 1,25 l", 238, ItemKind::Item, 'A')
            }]
        );
    }

    #[test]
    fn starts_at_the_top_when_the_photo_does_not_show_preis_eur() {
        let receipt = parse_kaufland_receipt(&[
            "irgendein Rest vom Kopf",
            "KLC.Nougat Pockets 2,79 B",
            "Barilla Girandole",
            "3 * 1,00 3,00 B",
            "Summe 5,79",
        ]);
        assert_eq!(
            labels_and_amounts(&receipt.items),
            [("KLC.Nougat Pockets", 279), ("Barilla Girandole", 300)]
        );
    }

    #[test]
    fn ends_the_block_at_the_payment_line_when_summe_is_unreadable() {
        let receipt = parse_block(
            &["Salami vegan 1,00 B", "KLC.Käseaufschnitt 1,89 B"],
            &[
                "Sunne 114883",
                "Kartenzahlung 2,89",
                "Steuer % Brutto Netto Steuer",
                "B 7,00% 2,89 2,70 0,19",
            ],
        );
        assert_eq!(receipt.items.len(), 2);
        assert_eq!(receipt.detected_total_cents, Some(289));
    }

    #[test]
    fn takes_a_lone_amount_without_tax_code_as_the_total_when_the_word_summe_is_lost() {
        let receipt = parse_block(
            &["Salami vegan 1,00 B", "KLC.Käseaufschnitt 1,89 B"],
            &["D u 2,89", "Kartenzahlung 2,89"],
        );
        assert_eq!(receipt.items.len(), 2);
        assert_eq!(receipt.detected_total_cents, Some(289));
    }

    #[test]
    fn prefers_the_total_that_payment_line_and_tax_table_agree_on_over_a_misread_summe() {
        let receipt = parse_block(
            &["Salami vegan 1,00 B", "KVeg.No Milk 0,95 A"],
            &[
                "Summe 7,95",
                "Kartenzahlung 1,95",
                "Steuer % Brutto Netto Steuer",
                "A 19,00% 0,95 0,80 0,15",
                "B 7,00% 1,00 0,93 0,07",
            ],
        );
        assert_eq!(receipt.detected_total_cents, Some(195));
    }

    #[test]
    fn repairs_a_misread_gross_amount_in_the_tax_table_from_net_and_tax() {
        let receipt = parse_block(
            &["KVeg.No Milk 0,95 A"],
            &["Summe 0,95", "Steuer % Brutto Netto Steuer", "A 19,00% 0,99 0,80 0,15"],
        );
        assert_eq!(receipt.tax_gross_cents, tax_table(&[('A', 95)]));
    }

    #[test]
    fn reads_a_tax_table_row_with_a_lost_gross_amount() {
        let receipt = parse_block(
            &["KVeg.No Milk 0,95 A"],
            &["Summe 0,95", "Steuer % Brutto Netto Steuer", "A 19,00% 099 0,80 0,15"],
        );
        assert_eq!(receipt.tax_gross_cents, tax_table(&[('A', 95)]));
    }

    #[test]
    fn reads_a_date_with_a_comma_instead_of_a_dot() {
        let receipt = parse_block(&["Salami vegan 1,00 B"], &["Summe 1,00", "Datum 27.10,26"]);
        assert_eq!(receipt.date.as_deref(), Some("2026-10-27"));
    }

    #[test]
    fn returns_no_positions_for_text_that_is_not_a_receipt() {
        let receipt = parse_kaufland_receipt(&["Lorem ipsum", "dolor sit amet", ""]);
        assert_eq!(receipt.items, []);
        assert_eq!(receipt.detected_total_cents, None);
        assert_eq!(receipt.date, None);
    }
}

mod check_receipt_fn {
    use super::*;

    #[test]
    fn reports_a_mismatch_between_positions_and_total() {
        let receipt = parse_block(&["Salami vegan 1,00 B"], &["Summe 1,50"]);
        let checks = check_receipt(&receipt);
        assert_eq!((checks.items_sum_cents, checks.total_matches), (100, Some(false)));
    }

    #[test]
    fn reports_a_mismatch_between_positions_and_tax_table() {
        let receipt = parse_block(
            &["Salami vegan 1,00 B", "KVeg.No Milk 0,95 A"],
            &["Summe 1,95", "A 19,00% 1,00 0,84 0,16", "B 7,00% 0,95 0,89 0,06"],
        );
        let checks = check_receipt(&receipt);
        assert_eq!(
            (checks.total_matches, checks.tax_table_matches),
            (Some(true), Some(false))
        );
    }

    #[test]
    fn cannot_judge_the_total_when_the_receipt_shows_none() {
        let receipt = parse_block(&["Salami vegan 1,00 B"], &[]);
        assert_eq!(check_receipt(&receipt).total_matches, None);
    }
}
