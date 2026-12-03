//! Rule set for the Kaufland receipt layout. Pure logic on text lines: it knows
//! nothing about images or Tesseract and is tested against typed-out receipts.
//!
//! Layout (see docs/PLAN.md, "Testzettel"):
//!   - The article block starts after "Preis EUR" and ends at "Summe".
//!   - An article line is text, price and a tax code (A or B).
//!   - A quantity line ("3 * 1,00") or weight line ("0,440 kg") belongs to the
//!     name in the line above and carries the price.
//!   - "Pfandartikel" is a deposit, optionally with the quantity in the same line.
//!   - A negative line is a discount: directly below an article it reduces that
//!     article, for the whole purchase it is spread over all positions by price.
//!   - Everything below "Summe" has no cost effect; total, tax table and date are
//!     read from there as check values.
//!
//! The lines usually come from OCR, so the patterns tolerate its typical slips
//! (a dot instead of the decimal comma, "8" instead of "B", "+" instead of "*").

use std::collections::BTreeMap;
use std::sync::LazyLock;

use fancy_regex::{Captures, Regex};

use crate::types::{ItemKind, ParsedItem, ParsedReceipt, ReceiptChecks};

const MERCHANT: &str = "Kaufland";
const UNKNOWN_LABEL: &str = "Unbekannter Artikel";

/// "2,79" – tolerant of a dot and of a stray space next to the separator.
const AMOUNT: &str = r"[0-9]{1,4}\s?[,.]\s?[0-9]{2}";

/// "Not followed by a letter, digit or underscore": the end of a word.
const WORD_END: &str = "(?![0-9A-Za-z_])";

fn regex(pattern: impl AsRef<str>) -> Regex {
    Regex::new(pattern.as_ref()).expect("the pattern is a valid regular expression")
}

macro_rules! pattern {
    ($name:ident, $build:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| regex($build));
    };
}

// Price at the end of a line: optional minus, amount, optional minus,
// optional tax code, at most two stray non-letters.
pattern!(
    PRICE_TAIL,
    format!(
        r"^(?<head>.*?)(?<![0-9,.])(?<minusBefore>-\s?)?(?<amount>{AMOUNT})(?<minusAfter>-)?\s*(?<code>[AB48R*6ß])?[^\p{{L}}\s]{{0,2}}$"
    )
);
// "3 * 1,00" at the end of the text before the price, optionally after a name.
pattern!(
    QUANTITY,
    format!(r"^(?<name>.*?)\s*(?<![0-9,.])(?<quantity>[0-9]{{1,3}})\s*(?<sign>[*x×+])\s*(?<unit>{AMOUNT})$")
);
// "3 *" – a quantity line whose total was lost; the "price" found is the unit price.
pattern!(
    QUANTITY_WITHOUT_TOTAL,
    r"^(?<name>.*?)\s*(?<![0-9,.])(?<quantity>[0-9]{1,3})\s*[*×]$"
);
// "0,440 kg"
pattern!(
    WEIGHT,
    format!(r"(?i)^(?<weight>[0-9]{{1,2}}\s?[,.]\s?[0-9]{{3}})\s*kg{WORD_END}")
);
pattern!(HEADER, r"(?i)^[^0-9A-Za-z_]{0,2}Pre[il1][sß]\s+\S{2,5}$");
pattern!(SUBTOTAL, format!("(?i)^Zwischensumme{WORD_END}"));
// Lines that can only appear below the article block, besides the fuzzy matches in `is_block_end`.
pattern!(
    BLOCK_END,
    format!("(?i)^(Bar{WORD_END}|Gegeben{WORD_END}|Rückgeld{WORD_END}|-?K-U-N-D)")
);
pattern!(ENDS_WITH_AMOUNT, format!(r"(?<![0-9,.])({AMOUNT})$"));
pattern!(ANY_AMOUNT, format!(r"(?<![0-9,.]){AMOUNT}(?![0-9,.])"));
// "179 B": a price whose comma was lost, recognisable by the tax code behind it.
pattern!(PRICE_WITHOUT_COMMA, r"(?<=\s)([0-9]{1,2})([0-9]{2})\s?([AB])$");
// "A 19,00% 0,95 0,80 0,15"; the rate may come out as "19,C0%" or "7,00C%".
pattern!(
    TAX_ROW,
    r"^(?<code>[AB])[^0-9A-Za-z_]{0,2}\s*(?<rate>[0-9]{1,2})\s?[,.]\s?\S{1,4}\s+(?<rest>.*)$"
);
pattern!(DEPOSIT, "(?i)pfand|leergut");
pattern!(DEPOSIT_LABEL, "(?i)^pfand");
pattern!(WHOLE_PURCHASE, "(?i)einkauf|gesamt|alles");
pattern!(
    DATE_LINE,
    format!(
        r"(?i)^Datum{WORD_END}[^0-9]*([0-9]{{1,2}})\s?[.,]\s?([0-9]{{1,2}})\s?[.,]\s?([0-9]{{4}}|[0-9]{{2}})(?![0-9])"
    )
);
pattern!(
    DATE_ANYWHERE,
    r"(?<![0-9])([0-9]{2})\.([0-9]{2})\.([0-9]{4}|[0-9]{2})(?![0-9])"
);
pattern!(SUMME, format!("(?i)^Summe{WORD_END}"));
pattern!(EUR, format!("(?i)^EUR{WORD_END}"));

pattern!(WHITESPACE, r"\s+");
pattern!(COMMA_LOOKALIKES, "[‚„]");
pattern!(APOSTROPHE_LOOKALIKES, "[‘’´`]");
pattern!(LEADING_JUNK, r"^[^\p{L}\p{N}]+");
pattern!(TRAILING_JUNK, r"[^\p{L}\p{N}.%)]+$");
pattern!(BLANK_BEFORE_STOP, " ([.,])");
pattern!(COMMA_OUTSIDE_NUMBER, "(?<![0-9]),|,(?![0-9])");
pattern!(TRAILING_NON_LETTER_TOKENS, r"(\s+[^\p{L}\s]+)+$");
pattern!(LETTER, r"\p{L}");
pattern!(NON_LETTER, r"\P{L}");
pattern!(FIRST_WORD, r"^\P{L}*(\p{L}+)");

fn is_match(pattern: &Regex, text: &str) -> bool {
    pattern.is_match(text).unwrap_or(false)
}

fn captures<'t>(pattern: &Regex, text: &'t str) -> Option<Captures<'t, str>> {
    pattern.captures(text).ok().flatten()
}

fn group<'t>(captures: &Captures<'t, str>, name: &str) -> Option<&'t str> {
    captures.name(name).map(|m| m.as_str())
}

/// What OCR makes of the tax codes.
fn tax_code_of(lookalike: &str) -> Option<char> {
    match lookalike {
        "A" | "4" | "R" | "*" => Some('A'),
        "B" | "8" | "6" | "ß" => Some('B'),
        _ => None,
    }
}

/// A quantity line whose printed total is not quantity times unit price: one of
/// the numbers was misread. The receipt total decides at the end which one.
struct Doubtful {
    /// Index into the list of positions.
    item: usize,
    computed_cents: i64,
}

/// Reads the text lines of a Kaufland receipt, from top to bottom.
pub fn parse_kaufland_receipt<S: AsRef<str>>(raw_lines: &[S]) -> ParsedReceipt {
    let lines: Vec<String> = raw_lines
        .iter()
        .map(|line| normalize_line(line.as_ref()))
        .filter(|line| !line.is_empty())
        .collect();

    let header_index = lines.iter().position(|line| is_match(&HEADER, line));
    // Without the header (photo starts at the first article) the block starts at
    // the top, and text before the first priced line is treated as receipt head.
    let has_header = header_index.is_some();

    let mut items: Vec<ParsedItem> = Vec::new();
    let mut pending_name: Option<String> = None;
    let mut quantity_awaiting_total: Option<usize> = None;
    let mut after_subtotal = false;
    let mut purchase_discount_cents = 0;
    let mut printed_total: Option<i64> = None;
    let mut doubtful: Vec<Doubtful> = Vec::new();

    // A name that is followed neither by a price nor by a quantity or weight line:
    // an article whose price was unreadable. What is left of the price at the end
    // of the line (a token without letters) is not part of the name.
    let flush_pending_name = |pending_name: &mut Option<String>, items: &mut Vec<ParsedItem>| {
        if let Some(name) = pending_name.take()
            && (has_header || !items.is_empty())
        {
            let stripped = TRAILING_NON_LETTER_TOKENS.replace(&name, "").into_owned();
            let label = if stripped.is_empty() { name } else { stripped };
            items.push(ParsedItem {
                needs_review: true,
                ..ParsedItem::new(label, 0, ItemKind::Item)
            });
        }
    };

    let mut index = header_index.map_or(0, |header| header + 1);
    while index < lines.len() {
        let line = lines[index].as_str();
        index += 1;

        if is_total_line(line) {
            printed_total = last_amount(line);
            break;
        }
        if is_block_end(line) {
            index -= 1;
            break;
        }
        if is_match(&SUBTOTAL, line) {
            after_subtotal = true;
            continue;
        }

        let Some(tail) = captures(&PRICE_TAIL, line) else {
            // A line without a price: the name of the article priced in the next line.
            let name = clean_label(line);
            if !name.is_empty() {
                flush_pending_name(&mut pending_name, &mut items);
                pending_name = Some(name);
            }
            continue;
        };

        // The text in front of the price, as printed: the patterns below need its
        // "*" and "kg". It is tidied only where it becomes a name.
        let head = LEADING_JUNK.replace(group(&tail, "head").unwrap_or(""), "");
        let head = head.trim();
        let amount = to_cents(group(&tail, "amount").unwrap_or("0,00"));
        let negative = group(&tail, "minusBefore").is_some() || group(&tail, "minusAfter").is_some();
        let tax_code = group(&tail, "code").and_then(tax_code_of);
        let awaiting_total = quantity_awaiting_total.take();

        if negative {
            flush_pending_name(&mut pending_name, &mut items);
            if is_match(&DEPOSIT, head) {
                // Returned deposit is a position of its own, not a discount on the article above.
                items.push(ParsedItem {
                    tax_code,
                    ..ParsedItem::new(clean_label(head), -amount, ItemKind::Deposit)
                });
                continue;
            }
            let whole_purchase = after_subtotal || is_match(&WHOLE_PURCHASE, head) || items.is_empty();
            if whole_purchase {
                purchase_discount_cents += amount;
            } else if let Some(previous) = items.last_mut()
                && previous.amount_cents - amount > 0
            {
                previous.amount_cents -= amount;
                // With a discount the printed total no longer has to match the arithmetic.
                let previous_index = items.len() - 1;
                if let Some(entry) = doubtful.iter().position(|d| d.item == previous_index) {
                    doubtful.remove(entry);
                }
            } else {
                let label = clean_label(head);
                let label = if label.is_empty() { "Rabatt".to_owned() } else { label };
                items.push(ParsedItem {
                    tax_code,
                    ..ParsedItem::new(label, -amount, ItemKind::Discount)
                });
            }
            continue;
        }

        if let Some(weight) = captures(&WEIGHT, head) {
            let label = pending_name.take();
            let unknown = label.is_none();
            let label = label.unwrap_or_else(|| UNKNOWN_LABEL.to_owned());
            let digits: String = group(&weight, "weight")
                .unwrap_or("")
                .chars()
                .filter(|c| !c.is_whitespace())
                .collect();
            let kind = kind_of(&label);
            items.push(ParsedItem {
                tax_code,
                weight_kg: digits.replacen(',', ".", 1).parse().ok(),
                needs_review: unknown,
                ..ParsedItem::new(label, amount, kind)
            });
            continue;
        }

        if let Some(quantity) = captures(&QUANTITY, head) {
            let count: u32 = group(&quantity, "quantity")
                .and_then(|digits| digits.parse().ok())
                .unwrap_or(0);
            let unit = to_cents(group(&quantity, "unit").unwrap_or("0,00"));
            let computed = i64::from(count) * unit;
            // "*" is the printed sign. Lookalikes only count if the arithmetic agrees,
            // so a label like "Wasser 6 x 1,50" is not mistaken for a quantity.
            if group(&quantity, "sign") == Some("*") || computed == amount {
                let name = clean_label(group(&quantity, "name").unwrap_or(""));
                if !name.is_empty() {
                    flush_pending_name(&mut pending_name, &mut items);
                }
                let (label, unknown) = name_or_pending(name, &mut pending_name);
                let kind = kind_of(&label);
                if computed != amount {
                    doubtful.push(Doubtful {
                        item: items.len(),
                        computed_cents: computed,
                    });
                }
                items.push(ParsedItem {
                    tax_code,
                    quantity: Some(count),
                    unit_price_cents: Some(unit),
                    needs_review: unknown,
                    ..ParsedItem::new(label, amount, kind)
                });
                continue;
            }
        }

        if let Some(quantity_only) = captures(&QUANTITY_WITHOUT_TOTAL, head) {
            // The total at the right edge is missing; quantity times unit price replaces it.
            let count: u32 = group(&quantity_only, "quantity")
                .and_then(|digits| digits.parse().ok())
                .unwrap_or(0);
            let name = clean_label(group(&quantity_only, "name").unwrap_or(""));
            if !name.is_empty() {
                flush_pending_name(&mut pending_name, &mut items);
            }
            let (label, _) = name_or_pending(name, &mut pending_name);
            let kind = kind_of(&label);
            quantity_awaiting_total = Some(items.len());
            items.push(ParsedItem {
                quantity: Some(count),
                unit_price_cents: Some(amount),
                needs_review: true,
                ..ParsedItem::new(label, i64::from(count) * amount, kind)
            });
            continue;
        }

        if letter_count(head) < 3 {
            // A price without a name; one or two stray letters are OCR noise, not a label.
            if let Some(awaiting) = awaiting_total {
                // The total of the quantity line above, split off into its own line.
                let item = &mut items[awaiting];
                item.amount_cents = amount;
                if tax_code.is_some() {
                    item.tax_code = tax_code;
                }
                item.needs_review = false;
                continue;
            }
            if let Some(label) = pending_name.take() {
                let kind = kind_of(&label);
                items.push(ParsedItem {
                    tax_code,
                    ..ParsedItem::new(label, amount, kind)
                });
                continue;
            }
            if tax_code.is_none() {
                // The total line whose word "Summe" was unreadable.
                printed_total = Some(amount);
                break;
            }
            items.push(ParsedItem {
                tax_code,
                needs_review: true,
                ..ParsedItem::new(UNKNOWN_LABEL, amount, ItemKind::Item)
            });
            continue;
        }

        // The ordinary case: name, price, tax code.
        flush_pending_name(&mut pending_name, &mut items);
        let label = clean_label(head);
        let kind = kind_of(&label);
        items.push(ParsedItem {
            tax_code,
            ..ParsedItem::new(label, amount, kind)
        });
    }
    flush_pending_name(&mut pending_name, &mut items);

    if purchase_discount_cents > 0 {
        spread_discount(&mut items, purchase_discount_cents);
    }

    // Below the block: payment, tax table and date as check values.
    let mut payment_total: Option<i64> = None;
    let mut tax_gross_cents: BTreeMap<char, i64> = BTreeMap::new();
    for line in lines.iter().skip(index) {
        if payment_total.is_none()
            && (word_like(line, "kartenzahlung", 3) || is_match(&EUR, line))
            && let Some(amount) = captures(&ENDS_WITH_AMOUNT, line)
        {
            payment_total = amount.get(1).map(|m| to_cents(m.as_str()));
            continue;
        }
        if let Some(tax_row) = captures(&TAX_ROW, line) {
            let code = group(&tax_row, "code").and_then(|code| code.chars().next());
            let rate: u32 = group(&tax_row, "rate")
                .and_then(|digits| digits.parse().ok())
                .unwrap_or(0);
            let gross = gross_from_tax_row(rate, &all_amounts(group(&tax_row, "rest").unwrap_or("")));
            if let (Some(code), Some(gross)) = (code, gross) {
                tax_gross_cents.entry(code).or_insert(gross);
            }
        }
    }

    let tax_total = if tax_gross_cents.is_empty() {
        None
    } else {
        Some(tax_gross_cents.values().sum())
    };
    // On a tie the printed total wins, then the payment line: the tax table is
    // only complete if every row was readable.
    let detected_total_cents = most_agreed_value(&[printed_total, payment_total, tax_total]);

    // Doubtful quantity lines: if quantity times unit price makes the positions
    // add up to the receipt total, or to the gross amount of their tax code, the
    // printed total was the misread number.
    let items_sum: i64 = items.iter().map(|item| item.amount_cents).sum();
    for entry in &doubtful {
        let change = entry.computed_cents - items[entry.item].amount_cents;
        let code = items[entry.item].tax_code;
        let code_sum: i64 = items
            .iter()
            .filter(|other| other.tax_code == code)
            .map(|other| other.amount_cents)
            .sum();
        let fixes_total = Some(items_sum + change) == detected_total_cents;
        let fixes_tax_code = code.is_some_and(|code| tax_gross_cents.get(&code) == Some(&(code_sum + change)));
        if fixes_total || fixes_tax_code {
            items[entry.item].amount_cents = entry.computed_cents;
            break;
        }
    }
    for entry in &doubtful {
        let item = &mut items[entry.item];
        if i64::from(item.quantity.unwrap_or(0)) * item.unit_price_cents.unwrap_or(0) != item.amount_cents {
            item.needs_review = true;
        }
    }

    // Exactly one article without a readable price: the receipt total says what
    // it cost. The position stays marked so that someone looks at it.
    let sum: i64 = items.iter().map(|item| item.amount_cents).sum();
    let mut unpriced = items
        .iter_mut()
        .filter(|item| item.amount_cents == 0 && item.needs_review);
    if let (Some(only), None, Some(total)) = (unpriced.next(), unpriced.next(), detected_total_cents) {
        let missing = total - sum;
        if missing > 0 {
            only.amount_cents = missing;
        }
    }

    ParsedReceipt {
        merchant: MERCHANT.to_owned(),
        date: find_date(&lines),
        detected_total_cents,
        tax_gross_cents,
        items,
    }
}

/// The name in front of a quantity, or else the name from the line above.
/// The flag says that neither was there.
fn name_or_pending(name: String, pending_name: &mut Option<String>) -> (String, bool) {
    if !name.is_empty() {
        *pending_name = None;
        return (name, false);
    }
    match pending_name.take() {
        Some(label) => (label, false),
        None => (UNKNOWN_LABEL.to_owned(), true),
    }
}

/// Compares the positions with the receipt total and with the tax table.
pub fn check_receipt(receipt: &ParsedReceipt) -> ReceiptChecks {
    let items_sum_cents: i64 = receipt.items.iter().map(|item| item.amount_cents).sum();
    let total_matches = receipt.detected_total_cents.map(|total| total == items_sum_cents);

    let mut tax_table_matches = None;
    if !receipt.tax_gross_cents.is_empty() && receipt.items.iter().all(|item| item.tax_code.is_some()) {
        let mut sums: BTreeMap<char, i64> = BTreeMap::new();
        for item in &receipt.items {
            if let Some(code) = item.tax_code {
                *sums.entry(code).or_insert(0) += item.amount_cents;
            }
        }
        tax_table_matches = Some(sums == receipt.tax_gross_cents);
    }

    ReceiptChecks {
        items_sum_cents,
        total_matches,
        tax_table_matches,
    }
}

/// Spreads a discount on the whole purchase over all positions in proportion to
/// their price. The reductions add up to exactly the discount: leftover cents go
/// to the positions with the largest remainder, earlier positions first.
pub fn spread_discount(items: &mut [ParsedItem], discount_cents: i64) {
    let base: i64 = items
        .iter()
        .filter(|item| item.amount_cents > 0)
        .map(|item| item.amount_cents)
        .sum();
    if base == 0 || discount_cents <= 0 {
        return;
    }

    struct Part {
        item: usize,
        cents: i64,
        remainder: i64,
    }
    let mut parts: Vec<Part> = items
        .iter()
        .enumerate()
        .filter(|(_, item)| item.amount_cents > 0)
        .map(|(index, item)| {
            let exact = discount_cents * item.amount_cents;
            Part {
                item: index,
                cents: exact / base,
                remainder: exact % base,
            }
        })
        .collect();
    let mut leftover = discount_cents - parts.iter().map(|part| part.cents).sum::<i64>();
    // The sort is stable, so earlier positions come first among equal remainders.
    parts.sort_by_key(|part| std::cmp::Reverse(part.remainder));
    for part in &mut parts {
        if leftover == 0 {
            break;
        }
        part.cents += 1;
        leftover -= 1;
    }
    for part in &parts {
        items[part.item].amount_cents -= part.cents;
    }
}

fn normalize_line(line: &str) -> String {
    // Tesseract likes typographic lookalikes of the comma and the apostrophe.
    let line = COMMA_LOOKALIKES.replace_all(line, ",");
    let line = APOSTROPHE_LOOKALIKES.replace_all(&line, "'");
    let line = WHITESPACE.replace_all(&line, " ");
    PRICE_WITHOUT_COMMA.replace(line.trim(), "${1},${2} ${3}").into_owned()
}

/// "Summe", also when OCR turns the narrow bold letters into "Sunne" or "Sullme".
/// A lookalike only counts without a tax code behind the amount; "Suppe 1,49 B"
/// is an article.
fn is_total_line(line: &str) -> bool {
    if is_match(&SUMME, line) {
        return true;
    }
    if !word_like(line, "summe", 2) {
        return false;
    }
    captures(&PRICE_TAIL, line).is_none_or(|tail| group(&tail, "code").is_none())
}

fn is_block_end(line: &str) -> bool {
    is_match(&BLOCK_END, line) || word_like(line, "kartenzahlung", 3) || word_like(line, "steuer", 1)
}

/// Does the line start with (something OCR made of) the given word? Compares the
/// letters up to the first digit, blanks removed, so "Kar tenzahlung 30,22" and
/// "Karterzahlung" both count as "kartenzahlung".
fn word_like(line: &str, word: &str, max_distance: usize) -> bool {
    let before_digits: String = line.chars().take_while(|c| !c.is_ascii_digit()).collect();
    let start = NON_LETTER.replace_all(&before_digits.to_lowercase(), "").into_owned();
    let first = captures(&FIRST_WORD, line)
        .and_then(|found| found.get(1).map(|m| m.as_str().to_lowercase()))
        .unwrap_or_default();
    let word: Vec<char> = word.chars().collect();
    [start, first].iter().any(|candidate| {
        let candidate: Vec<char> = candidate.chars().collect();
        candidate.len().abs_diff(word.len()) <= max_distance && edit_distance(&candidate, &word) <= max_distance
    })
}

/// Levenshtein distance.
fn edit_distance(a: &[char], b: &[char]) -> usize {
    let mut previous: Vec<usize> = (0..=b.len()).collect();
    for (i, a_char) in a.iter().enumerate() {
        let mut current = Vec::with_capacity(b.len() + 1);
        current.push(i + 1);
        for (j, b_char) in b.iter().enumerate() {
            let substitution = previous[j] + usize::from(a_char != b_char);
            current.push(substitution.min(previous[j + 1] + 1).min(current[j] + 1));
        }
        previous = current;
    }
    previous[b.len()]
}

/// Tidies an article name. Kaufland abbreviates with full stops ("Teek.Türk.Apfel");
/// the only commas in names are decimal commas ("2,5kg"). OCR adds stray
/// characters at both ends, a blank in front of a full stop, and reads a full
/// stop as a comma now and then.
fn clean_label(text: &str) -> String {
    let text = WHITESPACE.replace_all(text, " ");
    let text = LEADING_JUNK.replace(&text, "");
    let text = BLANK_BEFORE_STOP.replace_all(&text, "${1}");
    let text = COMMA_OUTSIDE_NUMBER.replace_all(&text, ".");
    let text = TRAILING_JUNK.replace(&text, "");
    text.trim().to_owned()
}

fn letter_count(text: &str) -> usize {
    LETTER.find_iter(text).filter(Result::is_ok).count()
}

fn kind_of(label: &str) -> ItemKind {
    if is_match(&DEPOSIT_LABEL, label) {
        ItemKind::Deposit
    } else {
        ItemKind::Item
    }
}

/// "2,79" → 279. The text has the shape of `AMOUNT`.
fn to_cents(amount: &str) -> i64 {
    let digits: String = amount.chars().filter(|c| !c.is_whitespace()).collect();
    let (euros, cents) = digits.split_once([',', '.']).unwrap_or((digits.as_str(), "0"));
    euros.parse::<i64>().unwrap_or(0) * 100 + cents.parse::<i64>().unwrap_or(0)
}

fn all_amounts(text: &str) -> Vec<i64> {
    ANY_AMOUNT
        .find_iter(text)
        .filter_map(Result::ok)
        .map(|found| to_cents(found.as_str()))
        .collect()
}

fn last_amount(text: &str) -> Option<i64> {
    all_amounts(text).last().copied()
}

/// Gross amount of one tax table row ("A 19,00% 0,95 0,80 0,15": gross, net, tax).
/// The three numbers check each other, so one misread number can be told apart.
fn gross_from_tax_row(rate_percent: u32, amounts: &[i64]) -> Option<i64> {
    let rate = f64::from(rate_percent) / 100.0;
    let near = |a: f64, b: i64| (a - b as f64).abs() <= 2.0;
    let net_of = |gross: i64| (gross as f64 / (1.0 + rate) + 0.5).floor();

    match *amounts {
        [gross, net, tax, ..] => {
            if gross == net + tax {
                Some(gross)
            } else if near(net as f64 * rate, tax) {
                // Gross misread: net and tax still fit the rate.
                Some(net + tax)
            } else {
                Some(gross)
            }
        }
        [first, second] => {
            if near(first as f64 * rate, second) {
                // net, tax
                Some(first + second)
            } else if near(net_of(first), second) || near(first as f64 - net_of(first), second) {
                // gross, …
                Some(first)
            } else {
                None
            }
        }
        _ => None,
    }
}

fn find_date(lines: &[String]) -> Option<String> {
    [&DATE_LINE, &DATE_ANYWHERE].into_iter().find_map(|pattern| {
        lines.iter().find_map(|line| {
            let found = captures(pattern, line)?;
            to_iso_date(found.get(1)?.as_str(), found.get(2)?.as_str(), found.get(3)?.as_str())
        })
    })
}

fn to_iso_date(day: &str, month: &str, year: &str) -> Option<String> {
    let day: u32 = day.parse().ok()?;
    let month: u32 = month.parse().ok()?;
    let mut full_year: u32 = year.parse().ok()?;
    if year.len() == 2 {
        full_year += 2000;
    }
    let valid = (1..=31).contains(&day) && (1..=12).contains(&month) && (2000..=2100).contains(&full_year);
    valid.then(|| format!("{full_year}-{month:02}-{day:02}"))
}

/// The value most sources agree on; on a tie the earlier source wins.
fn most_agreed_value(candidates: &[Option<i64>]) -> Option<i64> {
    let mut best = None;
    let mut best_count = 0;
    for candidate in candidates.iter().flatten() {
        let count = candidates.iter().filter(|other| **other == Some(*candidate)).count();
        if count > best_count {
            best = Some(*candidate);
            best_count = count;
        }
    }
    best
}
