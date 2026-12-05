//! Money is always an integer number of cents. These helpers are the only place
//! where cents turn into text and back.

use crate::Cents;

/// Formats cents with a decimal comma: 1163 → "11,63", -50 → "-0,50".
pub fn format_cents(cents: Cents) -> String {
    let sign = if cents < 0 { "-" } else { "" };
    let abs = cents.unsigned_abs();
    format!("{sign}{},{:02}", abs / 100, abs % 100)
}

/// Formats cents with the euro sign: 1163 → "11,63 €".
pub fn format_euro(cents: Cents) -> String {
    format!("{} €", format_cents(cents))
}

/// Reads an amount typed by a person: "40", "40,5", "40,50", "40.50", "-0,25", "1.234,56", "12 €".
///
/// Returns integer cents, or `None` if the text is not an amount. At most seven
/// digits before and two after the decimal separator are accepted.
pub fn parse_amount(input: &str) -> Option<Cents> {
    let cleaned: String = input.chars().filter(|&c| c != '€' && !is_space(c)).collect();
    if cleaned.is_empty() {
        return None;
    }

    let (negative, digits) = if let Some(rest) = cleaned.strip_prefix(['-', '−']) {
        (true, rest)
    } else {
        (false, cleaned.strip_prefix('+').unwrap_or(&cleaned))
    };

    // With both separators present, the last one is the decimal separator ("1.234,56").
    let mut text = digits.to_owned();
    if let (Some(last_comma), Some(last_dot)) = (text.rfind(','), text.rfind('.')) {
        let thousands = if last_comma > last_dot { '.' } else { ',' };
        text.retain(|c| c != thousands);
    }
    let text = text.replacen(',', ".", 1);

    let (euros, decimals) = match text.split_once('.') {
        Some((euros, decimals)) => (euros, decimals),
        None => (text.as_str(), "0"),
    };
    if !(1..=7).contains(&euros.len()) || !(1..=2).contains(&decimals.len()) {
        return None;
    }
    if !euros.bytes().chain(decimals.bytes()).all(|b| b.is_ascii_digit()) {
        return None;
    }
    let euros: Cents = euros.parse().ok()?;
    let mut fraction: Cents = decimals.parse().ok()?;
    if decimals.len() == 1 {
        fraction *= 10;
    }
    let cents = euros * 100 + fraction;
    Some(if negative { -cents } else { cents })
}

/// Whitespace as the browser's `\s` and `trim()` see it, so both sides of the API read amounts alike.
fn is_space(c: char) -> bool {
    c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}')
}
