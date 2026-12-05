//! Photo in, items out. `POST …/scan` answers with a draft that the person in front of the
//! screen splits and saves. The recognition itself lives in `splitti-ocr` and knows nothing
//! about groups. This file connects it to the group's storage.

use std::path::PathBuf;

use laravel::task;
use serde::Serialize;
use splitti_core::format_cents;
use splitti_ocr::{ItemKind, OcrConfig, OcrError, ParsedItem, Recognition, recognize_receipt};
use tokio::sync::Semaphore;

use crate::actions::images;
use crate::config::Splitti;

/// One recognition at a time: it keeps a small home server responsive when two people scan at
/// once. Later requests wait their turn.
static ONE_AT_A_TIME: Semaphore = Semaphore::const_new(1);

/// A draft. The server saves nothing yet except the image.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Scan {
    /// Handle of the uploaded image. The app sends it back when it saves the receipt.
    pub image_id: String,
    /// False if nothing usable was recognized: the receipt starts empty, with the image.
    pub usable: bool,
    pub merchant: String,
    pub date: Option<String>,
    pub detected_total_cents: Option<i64>,
    pub items: Vec<ScanItem>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanItem {
    pub label: String,
    pub amount_cents: i64,
    pub kind: &'static str,
    /// The recognition could not read the whole line. The app asks the user to check it.
    pub needs_review: bool,
}

/// Recognizes the photo and keeps its upright JPEG as a draft image of the group.
pub async fn scan(group_id: i64, image: Vec<u8>) -> laravel::Result<Scan> {
    let recognition = recognize_in_turn(image).await?;

    images::remove_old_drafts();
    let image_id = images::save_draft(group_id, &recognition.image)?;
    let items = match recognition.usable {
        true => recognition.receipt.items.iter().map(draft_item).collect(),
        false => Vec::new(),
    };

    Ok(Scan {
        image_id,
        usable: recognition.usable,
        merchant: recognition.receipt.merchant,
        date: recognition.receipt.date,
        detected_total_cents: recognition.receipt.detected_total_cents,
        items,
    })
}

async fn recognize_in_turn(image: Vec<u8>) -> laravel::Result<Recognition> {
    let config = OcrConfig::new(tessdata_dir());
    let _turn = ONE_AT_A_TIME.acquire().await?;

    match task::spawn_blocking(move || recognize_receipt(&image, &config)).await? {
        Ok(recognition) => Ok(recognition),
        // The file looked like an image but could not be decoded.
        Err(OcrError::UnreadableImage(_)) => Err(images::unreadable_image().into()),
        Err(error) => Err(error.into()),
    }
}

fn tessdata_dir() -> PathBuf {
    let dir = PathBuf::from(&laravel::config().section::<Splitti>().tessdata_dir);
    if dir.is_absolute() {
        dir
    } else {
        laravel::config().app.base_path.join(dir)
    }
}

/// Name of an item in the draft. Quantity and weight have no column of their own in the data
/// model. They become part of the name, as in the wireframe ("Barilla Girandole · 3 × 1,00").
pub fn draft_label(item: &ParsedItem) -> String {
    if let (Some(quantity), Some(unit_price)) = (item.quantity, item.unit_price_cents) {
        return format!("{} · {quantity} × {}", item.label, format_cents(unit_price));
    }
    if let Some(weight) = item.weight_kg {
        return format!("{} · {} kg", item.label, format!("{weight:.3}").replace('.', ","));
    }

    item.label.clone()
}

fn draft_item(item: &ParsedItem) -> ScanItem {
    // At most 80 characters as JavaScript counts them, the limit a saved item has.
    let mut label = draft_label(item);
    while label.encode_utf16().count() > 80 {
        label.pop();
    }

    ScanItem {
        label,
        amount_cents: item.amount_cents,
        kind: match item.kind {
            ItemKind::Item => "item",
            ItemKind::Deposit => "deposit",
            ItemKind::Discount => "discount",
        },
        needs_review: item.needs_review,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quantity_and_weight_become_part_of_the_name() {
        let mut pasta = ParsedItem::new("Barilla Girandole", 300, ItemKind::Item);
        pasta.quantity = Some(3);
        pasta.unit_price_cents = Some(100);
        assert_eq!(draft_label(&pasta), "Barilla Girandole · 3 × 1,00");

        let mut bananas = ParsedItem::new("Bananen", 87, ItemKind::Item);
        bananas.weight_kg = Some(0.44);
        assert_eq!(draft_label(&bananas), "Bananen · 0,440 kg");

        assert_eq!(draft_label(&ParsedItem::new("Brot", 199, ItemKind::Item)), "Brot");
    }

    #[test]
    fn a_long_name_is_cut_to_what_a_saved_position_may_have() {
        let item = draft_item(&ParsedItem::new("ä".repeat(120), 100, ItemKind::Item));

        assert_eq!(item.label.chars().count(), 80);
    }
}
