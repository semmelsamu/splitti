//! Ported from `money.test.ts`.

use splitti_core::{format_cents, format_euro, parse_amount};

// formatCents

#[test]
fn formats_cents_with_a_decimal_comma() {
    assert_eq!(format_cents(1163), "11,63");
    assert_eq!(format_cents(5), "0,05");
    assert_eq!(format_cents(0), "0,00");
    assert_eq!(format_cents(100_000), "1000,00");
}

#[test]
fn formats_negative_amounts() {
    assert_eq!(format_cents(-50), "-0,50");
    assert_eq!(format_cents(-1234), "-12,34");
}

/// The original rejected fractions of a cent (`formatCents(1.5)` throws). An
/// `i64` cannot hold one, so that is a compile error here; what remains to go
/// wrong at run time are the ends of the range.
#[test]
fn rejects_fractions_of_a_cent_by_type_and_formats_the_whole_range() {
    assert_eq!(format_cents(i64::MAX), "92233720368547758,07");
    assert_eq!(format_cents(i64::MIN), "-92233720368547758,08");
}

#[test]
fn adds_the_euro_sign() {
    assert_eq!(format_euro(802), "8,02 €");
}

// parseAmount

#[test]
fn reads_amounts() {
    let cases = [
        ("40", 4000),
        ("40,5", 4050),
        ("40,50", 4050),
        ("40.50", 4050),
        ("0,05", 5),
        (" 12,34 € ", 1234),
        ("-0,25", -25),
        ("1.234,56", 123_456),
        ("1,234.56", 123_456),
    ];
    for (text, cents) in cases {
        assert_eq!(parse_amount(text), Some(cents), "{text:?}");
    }
}

#[test]
fn rejects_what_is_not_an_amount() {
    for text in ["", "abc", "12,345", "1,2,3", "12,", ",50", "--5"] {
        assert_eq!(parse_amount(text), None, "{text:?}");
    }
}

#[test]
fn round_trips_with_format_cents() {
    for cents in [0, 1, 99, 100, 1163, 99999, -1, -250] {
        assert_eq!(parse_amount(&format_cents(cents)), Some(cents));
    }
}
