//! Shared types of the text recognition. The interface of the whole crate is
//! "image in, positions out" (see `lib.rs`), so the engine behind it stays replaceable.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// What a position on a receipt is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ItemKind {
    Item,
    Deposit,
    Discount,
}

/// One position as read from the receipt, before it becomes a draft in the UI.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedItem {
    pub label: String,
    /// After deduction of discounts that belong to this position.
    pub amount_cents: i64,
    pub kind: ItemKind,
    /// Tax code printed after the price (Kaufland: A = 19 %, B = 7 %). Missing if unreadable.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tax_code: Option<char>,
    /// Only for quantity lines ("3 * 1,00").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quantity: Option<u32>,
    /// Only for quantity lines ("3 * 1,00").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unit_price_cents: Option<i64>,
    /// Only for goods sold by weight ("0,440 kg").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weight_kg: Option<f64>,
    /// Set when the line could not be read completely, e.g. a name without a price.
    #[serde(default, skip_serializing_if = "is_false")]
    pub needs_review: bool,
}

impl ParsedItem {
    /// A position with nothing but name, amount and kind.
    pub fn new(label: impl Into<String>, amount_cents: i64, kind: ItemKind) -> Self {
        Self {
            label: label.into(),
            amount_cents,
            kind,
            tax_code: None,
            quantity: None,
            unit_price_cents: None,
            weight_kg: None,
            needs_review: false,
        }
    }
}

// The signature is dictated by serde.
fn is_false(value: &bool) -> bool {
    !*value
}

/// What the rule set read from the text lines of a receipt.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedReceipt {
    pub merchant: String,
    /// `YYYY-MM-DD`, or `None` if the receipt shows no readable date.
    pub date: Option<String>,
    /// The total printed on the receipt, or `None` if unreadable.
    pub detected_total_cents: Option<i64>,
    /// Gross amounts of the tax table per tax code.
    pub tax_gross_cents: BTreeMap<char, i64>,
    pub items: Vec<ParsedItem>,
}

/// The second check from the plan: positions against total and tax table.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptChecks {
    pub items_sum_cents: i64,
    /// `None` if the receipt total could not be read.
    pub total_matches: Option<bool>,
    /// `None` if the tax table could not be read or a position has no tax code.
    pub tax_table_matches: Option<bool>,
}

/// A word as delivered by Tesseract, in pixels of the image that was recognized.
#[derive(Debug, Clone, PartialEq)]
pub struct OcrWord {
    pub text: String,
    pub left: i32,
    pub top: i32,
    pub width: i32,
    pub height: i32,
    /// 0–100
    pub confidence: f64,
}

/// A piece of recognized text with its place on the receipt (pixels of the working image).
#[derive(Debug, Clone, PartialEq)]
pub struct TextFragment {
    pub text: String,
    /// 0–100, average over its words.
    pub confidence: f64,
    pub left: f64,
    pub right: f64,
    /// Center of the band of letters.
    pub cx: f64,
    pub cy: f64,
}

/// A text line of the receipt: fragments from left to right, name first, price last.
#[derive(Debug, Clone, PartialEq)]
pub struct OcrLine {
    pub text: String,
    pub fragments: Vec<TextFragment>,
}
