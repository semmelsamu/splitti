//! Collects what the calculation core needs from the database. All arithmetic happens in
//! `splitti-core`. This file only reads rows.

use std::collections::{BTreeMap, HashMap};

use laravel::db;
use splitti_core::{BalancePayment, BalanceReceipt, SplitItem, compute_balances};

#[derive(db::FromRow)]
struct ItemRow {
    id: i64,
    receipt_id: i64,
    amount_cents: i64,
}

#[derive(db::FromRow)]
struct ShareRow {
    item_id: i64,
    member_id: i64,
}

#[derive(db::FromRow)]
struct ReceiptRow {
    id: i64,
    paid_by: i64,
}

#[derive(db::FromRow)]
struct PaymentRow {
    from_member: i64,
    to_member: i64,
    amount_cents: i64,
}

/// Running number of each receipt within its group, starting at 0 and counting deleted receipts
/// too, so that a receipt keeps its number for good. The number decides who gets the odd cent.
pub async fn receipt_rotations(group_id: i64) -> laravel::Result<HashMap<i64, u64>> {
    let ids = db::query!("SELECT id FROM receipts WHERE group_id = {group_id} ORDER BY id ASC")
        .select_as::<i64>()
        .await?;

    Ok(ids
        .into_iter()
        .enumerate()
        .map(|(index, id)| (id, index as u64))
        .collect())
}

/// Balance of every member of the group in cents. Positive means the group owes them.
pub async fn of_group(group_id: i64) -> laravel::Result<BTreeMap<i64, i64>> {
    let member_ids = db::query!("SELECT id FROM members WHERE group_id = {group_id} ORDER BY id ASC")
        .select_as::<i64>()
        .await?;
    let rotations = receipt_rotations(group_id).await?;

    let items = db::query!(
        "SELECT items.id, items.receipt_id, items.amount_cents FROM items
         JOIN receipts ON receipts.id = items.receipt_id
         WHERE receipts.group_id = {group_id} AND receipts.deleted_at IS NULL
         ORDER BY items.receipt_id ASC, items.position ASC"
    )
    .select_as::<ItemRow>()
    .await?;
    let shares = db::query!(
        "SELECT shares.item_id, shares.member_id FROM shares
         JOIN items ON items.id = shares.item_id
         JOIN receipts ON receipts.id = items.receipt_id
         WHERE receipts.group_id = {group_id} AND receipts.deleted_at IS NULL"
    )
    .select_as::<ShareRow>()
    .await?;

    let mut members_by_item: HashMap<i64, Vec<i64>> = HashMap::new();
    for share in shares {
        members_by_item.entry(share.item_id).or_default().push(share.member_id);
    }
    let mut items_by_receipt: HashMap<i64, Vec<SplitItem>> = HashMap::new();
    for item in items {
        let members = members_by_item.remove(&item.id).unwrap_or_default();
        items_by_receipt
            .entry(item.receipt_id)
            .or_default()
            .push(SplitItem::new(item.amount_cents, members));
    }

    let receipts = db::query!("SELECT id, paid_by FROM receipts WHERE group_id = {group_id} AND deleted_at IS NULL")
        .select_as::<ReceiptRow>()
        .await?
        .into_iter()
        .map(|receipt| BalanceReceipt {
            paid_by: receipt.paid_by,
            items: items_by_receipt.remove(&receipt.id).unwrap_or_default(),
            rotation: rotations.get(&receipt.id).copied().unwrap_or(0),
        })
        .collect::<Vec<_>>();

    let payments = db::query!(
        "SELECT from_member, to_member, amount_cents FROM payments
         WHERE group_id = {group_id} AND deleted_at IS NULL"
    )
    .select_as::<PaymentRow>()
    .await?
    .into_iter()
    .map(|payment| BalancePayment {
        from: payment.from_member,
        to: payment.to_member,
        amount_cents: payment.amount_cents,
    })
    .collect::<Vec<_>>();

    Ok(compute_balances(&member_ids, &receipts, &payments)?)
}
