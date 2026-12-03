//! Receipts with their positions and shares. A manual entry is a receipt with a single position,
//! so scanned and manual costs take the same path.
//!
//! Every function takes the group and checks that receipts, positions and members belong to it;
//! an id from another group is treated as not existing.

use std::collections::{BTreeSet, HashMap};

use laravel::db;
use serde::Serialize;
use serde_json::Value;
use splitti_core::{SplitItem, format_euro, split_receipt};

use crate::actions::changes::{self, Change};
use crate::actions::{balances, images, members};
use crate::http::context::Group;
use crate::support::input::{self, Fields};
use crate::support::time::{german_date, now_iso};
use crate::support::{ApiError, ApiResult};

pub struct ItemInput {
    /// Id of the existing position when changing a receipt; none for new ones.
    pub id: Option<i64>,
    pub label: String,
    pub amount_cents: i64,
    pub kind: String,
    /// Who shares the position in equal parts. Empty: nobody bears it.
    pub member_ids: Vec<i64>,
}

pub struct ReceiptInput {
    pub paid_by: i64,
    pub date: String,
    pub merchant: String,
    pub source: String,
    pub detected_total_cents: Option<i64>,
    pub image_id: Option<String>,
    pub items: Vec<ItemInput>,
}

impl ReceiptInput {
    pub fn parse(fields: &Fields) -> ApiResult<Self> {
        let paid_by = input::id(fields.get("paidBy"), "Es fehlt, wer bezahlt hat.")?;
        let date = input::date(fields.get("date"))?;
        let merchant = input::text(
            fields.get("merchant"),
            "Die Bezeichnung fehlt.",
            60,
            "Die Bezeichnung ist zu lang (höchstens 60 Zeichen).",
        )?;
        let source = match fields.get("source") {
            Some(Value::String(source)) if source == "scan" || source == "manual" => source.clone(),
            _ => return Err(ApiError::invalid("Die Herkunft des Belegs ist ungültig.")),
        };
        let detected_total_cents = match fields.get("detectedTotalCents") {
            None | Some(Value::Null) => None,
            value => Some(input::cents(value, "Die Zettelsumme")?),
        };
        let image_id = match fields.get("imageId") {
            None | Some(Value::Null) => None,
            Some(Value::String(image_id)) => Some(image_id.clone()),
            Some(_) => return Err(input::generic()),
        };
        let items = match fields.get("items") {
            Some(Value::Array(items)) if items.is_empty() => {
                return Err(ApiError::invalid("Der Beleg hat keine Positionen."));
            }
            Some(Value::Array(items)) if items.len() > 300 => {
                return Err(ApiError::invalid("Der Beleg hat zu viele Positionen."));
            }
            Some(Value::Array(items)) => items.iter().map(ItemInput::parse).collect::<ApiResult<Vec<_>>>()?,
            _ => return Err(ApiError::invalid("Der Beleg hat keine Positionen.")),
        };

        Ok(Self {
            paid_by,
            date,
            merchant,
            source,
            detected_total_cents,
            image_id,
            items,
        })
    }
}

impl ItemInput {
    fn parse(value: &Value) -> ApiResult<Self> {
        let fields = Fields::from_value(value)?;

        let id = match fields.get("id") {
            None => None,
            value => Some(input::id(value, "Die Eingabe ist ungültig.")?),
        };
        let label = input::text(
            fields.get("label"),
            "Die Bezeichnung einer Position fehlt.",
            80,
            "Die Bezeichnung einer Position ist zu lang (höchstens 80 Zeichen).",
        )?;
        let amount_cents = input::cents(fields.get("amountCents"), "Der Betrag einer Position")?;
        if amount_cents == 0 {
            return Err(ApiError::invalid("Eine Position hat noch keinen Preis."));
        }
        let kind = match fields.get("kind") {
            Some(Value::String(kind)) if ["item", "deposit", "discount"].contains(&kind.as_str()) => kind.clone(),
            _ => return Err(ApiError::invalid("Die Art einer Position ist ungültig.")),
        };
        // May be empty: a position nobody is selected for is borne by nobody and does not count
        // for the balances. The app warns before saving such a receipt.
        let member_ids = match fields.get("memberIds") {
            Some(Value::Array(ids)) => ids
                .iter()
                .map(|value| input::id(Some(value), "Die Eingabe ist ungültig."))
                .collect::<ApiResult<Vec<_>>>()?,
            _ => return Err(ApiError::invalid("Die Zuordnung einer Position fehlt.")),
        };

        Ok(Self {
            id,
            label,
            amount_cents,
            kind,
            member_ids,
        })
    }

    fn members(&self) -> BTreeSet<i64> {
        self.member_ids.iter().copied().collect()
    }
}

#[derive(Debug, Clone, db::FromRow)]
struct ReceiptRow {
    id: i64,
    paid_by: i64,
    date: String,
    merchant: String,
    detected_total_cents: Option<i64>,
    image_path: Option<String>,
    source: String,
    created_at: String,
    deleted_at: Option<String>,
}

#[derive(Debug, Clone, db::FromRow)]
struct ItemRow {
    id: i64,
    receipt_id: i64,
    label: String,
    amount_cents: i64,
    kind: String,
    position: i64,
    needs_review: bool,
}

#[derive(db::FromRow)]
struct ShareRow {
    item_id: i64,
    member_id: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub id: i64,
    pub label: String,
    pub amount_cents: i64,
    pub kind: String,
    /// Empty for a position nobody is selected for.
    pub member_ids: Vec<i64>,
    /// The recognition was unsure about this line and nobody has saved the receipt since.
    pub needs_review: bool,
    #[serde(skip)]
    position: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptSummary {
    pub id: i64,
    pub merchant: String,
    pub date: String,
    pub source: String,
    pub paid_by: i64,
    /// Sum of all positions: what was paid. Positions nobody is selected for are part of it,
    /// but do not count for the balances.
    pub total_cents: i64,
    pub has_image: bool,
    pub item_count: usize,
    /// Number of positions nobody is selected for: what is still to be split.
    pub open_count: usize,
    pub created_at: String,
    pub deleted_at: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Share {
    pub member_id: i64,
    pub cents: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptDetail {
    #[serde(flatten)]
    pub summary: ReceiptSummary,
    pub detected_total_cents: Option<i64>,
    pub items: Vec<Item>,
    /// What each member bears of this receipt, rounded per the rules of the plan.
    pub shares: Vec<Share>,
    pub history: Vec<Change>,
}

fn unknown_receipt() -> ApiError {
    ApiError::new(404, "not_found", "Diesen Beleg gibt es in der Gruppe nicht.")
}

/// The receipt with this id in this group, deleted or not; otherwise a 404.
async fn receipt_row(group: &Group, receipt_id: i64) -> laravel::Result<ReceiptRow> {
    let group_id = group.id;
    let row = db::query!(
        "SELECT id, paid_by, date, merchant, detected_total_cents, image_path, source, created_at, deleted_at
         FROM receipts WHERE id = {receipt_id} AND group_id = {group_id}"
    )
    .select_one_as::<ReceiptRow>()
    .await?
    .ok_or_else(unknown_receipt)?;

    Ok(row)
}

/// Payer and everyone with a share must be members of this group.
async fn assert_members_of_group(group: &Group, input: &ReceiptInput) -> laravel::Result<HashMap<i64, String>> {
    let names: HashMap<i64, String> = members::list(group.id)
        .await?
        .into_iter()
        .map(|member| (member.id, member.name))
        .collect();

    if !names.contains_key(&input.paid_by) {
        return Err(ApiError::invalid("Wer bezahlt hat, gehört nicht zur Gruppe.").into());
    }
    for item in &input.items {
        if item.member_ids.iter().any(|member_id| !names.contains_key(member_id)) {
            return Err(ApiError::invalid(format!(
                "Bei „{}“ ist jemand ausgewählt, der nicht zur Gruppe gehört.",
                item.label
            ))
            .into());
        }
    }

    Ok(names)
}

async fn insert_item(receipt_id: i64, item: &ItemInput, position: i64) -> laravel::Result<()> {
    let (label, amount_cents, kind) = (item.label.as_str(), item.amount_cents, item.kind.as_str());
    let item_id = db::query!(
        "INSERT INTO items (receipt_id, label, amount_cents, kind, position)
         VALUES ({receipt_id}, {label}, {amount_cents}, {kind}, {position}) RETURNING id"
    )
    .insert_returning_id()
    .await?
    .expect("inserted item id");

    insert_shares(item_id, item).await
}

async fn insert_shares(item_id: i64, item: &ItemInput) -> laravel::Result<()> {
    for member_id in item.members() {
        db::query!("INSERT INTO shares (item_id, member_id) VALUES ({item_id}, {member_id})")
            .insert()
            .await?;
    }

    Ok(())
}

pub async fn create(group: &Group, input: &ReceiptInput, actor: Option<i64>) -> laravel::Result<i64> {
    assert_members_of_group(group, input).await?;
    // The image is moved first: if that fails, nothing is written to the database.
    let image_path = match &input.image_id {
        Some(image_id) if !image_id.is_empty() => Some(images::adopt_draft(group.id, image_id)?),
        _ => None,
    };

    let group_id = group.id;
    let (paid_by, date, merchant) = (input.paid_by, input.date.as_str(), input.merchant.as_str());
    let (detected, source, now) = (input.detected_total_cents, input.source.as_str(), now_iso());
    db::transaction(async |_| {
        let receipt_id = db::query!(
            "INSERT INTO receipts
                (group_id, paid_by, date, merchant, detected_total_cents, image_path, source, created_by, created_at)
             VALUES
                ({group_id}, {paid_by}, {date}, {merchant}, {detected}, {image_path}, {source}, {actor}, {now})
             RETURNING id"
        )
        .insert_returning_id()
        .await?
        .expect("inserted receipt id");

        for (position, item) in input.items.iter().enumerate() {
            insert_item(receipt_id, item, position as i64).await?;
        }
        changes::log(
            group_id,
            actor,
            "receipt",
            receipt_id,
            "created",
            "hat den Beleg angelegt",
        )
        .await?;

        Ok(receipt_id)
    })
    .await
}

async fn load_items(receipt_ids: &[i64]) -> laravel::Result<HashMap<i64, Vec<Item>>> {
    let mut result: HashMap<i64, Vec<Item>> = HashMap::new();
    if receipt_ids.is_empty() {
        return Ok(result);
    }

    let rows = db::query!(
        "SELECT id, receipt_id, label, amount_cents, kind, position, needs_review FROM items
         WHERE receipt_id IN ({...receipt_ids}) ORDER BY receipt_id ASC, position ASC, id ASC"
    )
    .select_as::<ItemRow>()
    .await?;
    let shares = db::query!(
        "SELECT shares.item_id, shares.member_id FROM shares
         JOIN items ON items.id = shares.item_id
         WHERE items.receipt_id IN ({...receipt_ids}) ORDER BY shares.member_id ASC"
    )
    .select_as::<ShareRow>()
    .await?;

    let mut members_by_item: HashMap<i64, Vec<i64>> = HashMap::new();
    for share in shares {
        members_by_item.entry(share.item_id).or_default().push(share.member_id);
    }
    for row in rows {
        result.entry(row.receipt_id).or_default().push(Item {
            id: row.id,
            label: row.label,
            amount_cents: row.amount_cents,
            kind: row.kind,
            member_ids: members_by_item.remove(&row.id).unwrap_or_default(),
            needs_review: row.needs_review,
            position: row.position,
        });
    }

    Ok(result)
}

fn summary(row: &ReceiptRow, items: &[Item]) -> ReceiptSummary {
    ReceiptSummary {
        id: row.id,
        merchant: row.merchant.clone(),
        date: row.date.clone(),
        source: row.source.clone(),
        paid_by: row.paid_by,
        total_cents: items.iter().map(|item| item.amount_cents).sum(),
        has_image: row.image_path.is_some(),
        item_count: items.len(),
        open_count: items.iter().filter(|item| item.member_ids.is_empty()).count(),
        created_at: row.created_at.clone(),
        deleted_at: row.deleted_at.clone(),
    }
}

/// All receipts of the group, newest first, including deleted ones.
pub async fn list(group: &Group) -> laravel::Result<Vec<ReceiptSummary>> {
    let group_id = group.id;
    let rows = db::query!(
        "SELECT id, paid_by, date, merchant, detected_total_cents, image_path, source, created_at, deleted_at
         FROM receipts WHERE group_id = {group_id} ORDER BY date DESC, id DESC"
    )
    .select_as::<ReceiptRow>()
    .await?;
    let ids: Vec<i64> = rows.iter().map(|row| row.id).collect();
    let items = load_items(&ids).await?;

    Ok(rows
        .iter()
        .map(|row| summary(row, items.get(&row.id).map(Vec::as_slice).unwrap_or_default()))
        .collect())
}

/// The receipt in full: positions, what each member bears, and its history.
pub async fn get(group: &Group, receipt_id: i64) -> laravel::Result<ReceiptDetail> {
    let row = receipt_row(group, receipt_id).await?;
    let items = load_items(&[row.id]).await?.remove(&row.id).unwrap_or_default();
    let rotation = balances::receipt_rotations(group.id)
        .await?
        .get(&row.id)
        .copied()
        .unwrap_or(0);

    let split_items: Vec<SplitItem> = items
        .iter()
        .map(|item| SplitItem::new(item.amount_cents, item.member_ids.clone()))
        .collect();
    let shares = split_receipt(&split_items, rotation)?
        .into_iter()
        .map(|(member_id, cents)| Share { member_id, cents })
        .collect();

    Ok(ReceiptDetail {
        summary: summary(&row, &items),
        detected_total_cents: row.detected_total_cents,
        items,
        shares,
        history: changes::of_receipt(group.id, row.id).await?,
    })
}

/// Path of the receipt's image relative to the data directory.
pub async fn image_path(group: &Group, receipt_id: i64) -> laravel::Result<String> {
    let row = receipt_row(group, receipt_id).await?;

    Ok(row
        .image_path
        .ok_or_else(|| ApiError::new(404, "not_found", "Zu diesem Beleg gibt es kein Zettelbild."))?)
}

fn quote(label: &str) -> String {
    format!("„{label}“")
}

/// One sentence per kind of change; many changes of a kind are counted instead of listed.
fn sentences(names: &[String], one: impl Fn(&str) -> String, many: impl Fn(usize) -> String) -> Vec<String> {
    match names.len() {
        0 => Vec::new(),
        1..=3 => names.iter().map(|name| one(name)).collect(),
        count => vec![many(count)],
    }
}

pub async fn update(group: &Group, receipt_id: i64, input: &ReceiptInput, actor: Option<i64>) -> laravel::Result<()> {
    let row = receipt_row(group, receipt_id).await?;
    if row.deleted_at.is_some() {
        return Err(ApiError::new(
            409,
            "deleted",
            "Dieser Beleg ist gelöscht. Stelle ihn wieder her, bevor du ihn änderst.",
        )
        .into());
    }
    let member_names = assert_members_of_group(group, input).await?;

    let before = load_items(&[row.id]).await?.remove(&row.id).unwrap_or_default();
    let before_by_id: HashMap<i64, &Item> = before.iter().map(|item| (item.id, item)).collect();
    for item in &input.items {
        if item.id.is_some_and(|id| !before_by_id.contains_key(&id)) {
            return Err(
                ApiError::invalid(format!("Die Position „{}“ gehört nicht zu diesem Beleg.", item.label)).into(),
            );
        }
    }

    // What changed, in words for the change log.
    let mut lines: Vec<String> = Vec::new();
    if input.merchant != row.merchant {
        lines.push(format!("hat den Beleg in {} umbenannt", quote(&input.merchant)));
    }
    if input.date != row.date {
        lines.push(format!("hat das Datum auf {} geändert", german_date(&input.date)));
    }
    if input.paid_by != row.paid_by {
        let name = |id: i64| member_names.get(&id).map(String::as_str).unwrap_or("?");
        lines.push(format!(
            "hat „Bezahlt von“ von {} auf {} geändert",
            name(row.paid_by),
            name(input.paid_by)
        ));
    }

    let kept: BTreeSet<i64> = input.items.iter().filter_map(|item| item.id).collect();
    let (mut renamed, mut repriced, mut reassigned, mut added) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    for item in &input.items {
        let Some(old) = item.id.and_then(|id| before_by_id.get(&id)) else {
            added.push(item.label.clone());
            continue;
        };
        if old.label != item.label {
            renamed.push(format!("{} in {}", quote(&old.label), quote(&item.label)));
        }
        if old.amount_cents != item.amount_cents {
            repriced.push(format!(
                "{} von {} auf {}",
                quote(&item.label),
                format_euro(old.amount_cents),
                format_euro(item.amount_cents)
            ));
        }
        if old.member_ids.iter().copied().collect::<BTreeSet<_>>() != item.members() {
            reassigned.push(item.label.clone());
        }
    }
    let removed: Vec<String> = before
        .iter()
        .filter(|item| !kept.contains(&item.id))
        .map(|item| item.label.clone())
        .collect();

    lines.extend(sentences(
        &renamed,
        |text| format!("hat {text} umbenannt"),
        |count| format!("hat {count} Positionen umbenannt"),
    ));
    lines.extend(sentences(
        &repriced,
        |text| format!("hat den Preis von {text} geändert"),
        |count| format!("hat den Preis von {count} Positionen geändert"),
    ));
    lines.extend(sentences(
        &reassigned,
        |label| format!("hat {} neu zugeordnet", quote(label)),
        |count| format!("hat {count} Positionen neu zugeordnet"),
    ));
    lines.extend(sentences(
        &added,
        |label| format!("hat {} hinzugefügt", quote(label)),
        |count| format!("hat {count} Positionen hinzugefügt"),
    ));
    lines.extend(sentences(
        &removed,
        |label| format!("hat {} gelöscht", quote(label)),
        |count| format!("hat {count} Positionen gelöscht"),
    ));

    let reordered = lines.is_empty()
        && input.items.iter().enumerate().any(|(index, item)| {
            item.id.and_then(|id| before_by_id.get(&id)).map(|old| old.position) != Some(index as i64)
        });
    if lines.is_empty() && !reordered && input.detected_total_cents == row.detected_total_cents {
        return Ok(()); // Nothing changed: no write, no log entry.
    }

    let group_id = group.id;
    let (paid_by, date, merchant) = (input.paid_by, input.date.as_str(), input.merchant.as_str());
    let detected = input.detected_total_cents;
    db::transaction(async |_| {
        db::query!(
            "UPDATE receipts SET paid_by = {paid_by}, date = {date}, merchant = {merchant},
                detected_total_cents = {detected}
             WHERE id = {receipt_id}"
        )
        .update()
        .await?;

        // Positions that are gone; their shares go with them.
        for item in before.iter().filter(|item| !kept.contains(&item.id)) {
            let item_id = item.id;
            db::query!("DELETE FROM shares WHERE item_id = {item_id}")
                .delete()
                .await?;
            db::query!("DELETE FROM items WHERE id = {item_id}").delete().await?;
        }
        for (position, item) in input.items.iter().enumerate() {
            let position = position as i64;
            let Some(item_id) = item.id else {
                insert_item(receipt_id, item, position).await?;
                continue;
            };

            let (label, amount_cents, kind) = (item.label.as_str(), item.amount_cents, item.kind.as_str());
            // Whoever saves the receipt has seen the marks of the recognition.
            db::query!(
                "UPDATE items SET label = {label}, amount_cents = {amount_cents}, kind = {kind},
                    position = {position}, needs_review = 0
                 WHERE id = {item_id}"
            )
            .update()
            .await?;
            db::query!("DELETE FROM shares WHERE item_id = {item_id}")
                .delete()
                .await?;
            insert_shares(item_id, item).await?;
        }

        for line in &lines {
            changes::log(group_id, actor, "receipt", receipt_id, "updated", line).await?;
        }

        Ok(())
    })
    .await
}

/// Marks the receipt as deleted; it no longer counts but can be restored.
pub async fn delete(group: &Group, receipt_id: i64, actor: Option<i64>) -> laravel::Result<()> {
    let row = receipt_row(group, receipt_id).await?;
    if row.deleted_at.is_some() {
        return Ok(());
    }

    let (group_id, now) = (group.id, now_iso());
    db::transaction(async |_| {
        db::query!("UPDATE receipts SET deleted_at = {now} WHERE id = {receipt_id}")
            .update()
            .await?;

        changes::log(
            group_id,
            actor,
            "receipt",
            receipt_id,
            "deleted",
            "hat den Beleg gelöscht",
        )
        .await
    })
    .await
}

pub async fn restore(group: &Group, receipt_id: i64, actor: Option<i64>) -> laravel::Result<()> {
    let row = receipt_row(group, receipt_id).await?;
    if row.deleted_at.is_none() {
        return Ok(());
    }

    let group_id = group.id;
    db::transaction(async |_| {
        db::query!("UPDATE receipts SET deleted_at = NULL WHERE id = {receipt_id}")
            .update()
            .await?;

        changes::log(
            group_id,
            actor,
            "receipt",
            receipt_id,
            "restored",
            "hat den Beleg wiederhergestellt",
        )
        .await
    })
    .await
}
