//! Payments between two members: a transfer that was actually made, entered to even out
//! balances. Deleting is done with a timestamp, like receipts.

use laravel::db;
use serde::Serialize;
use splitti_core::{format_euro, settle};

use crate::actions::{balances, changes, members};
use crate::http::context::Group;
use crate::support::input::{self, Fields};
use crate::support::time::now_iso;
use crate::support::{ApiError, ApiResult};

pub struct NewPayment {
    pub from: i64,
    pub to: i64,
    pub amount_cents: i64,
    pub date: String,
}

impl NewPayment {
    pub fn parse(fields: &Fields) -> ApiResult<Self> {
        let from = input::id(fields.get("from"), "Es fehlt, wer gezahlt hat.")?;
        let to = input::id(fields.get("to"), "Es fehlt, an wen gezahlt wurde.")?;
        let amount_cents = amount(fields)?;
        let date = input::date(fields.get("date"))?;

        if from == to {
            return Err(ApiError::invalid("Eine Zahlung an sich selbst gibt es nicht."));
        }

        Ok(Self {
            from,
            to,
            amount_cents,
            date,
        })
    }
}

fn amount(fields: &Fields) -> ApiResult<i64> {
    let Some(value @ serde_json::Value::Number(_)) = fields.get("amountCents") else {
        return Err(ApiError::invalid("Der Betrag fehlt."));
    };
    let Some(cents) = input::integer(value) else {
        return Err(ApiError::invalid("Der Betrag muss ein ganzer Cent-Betrag sein."));
    };
    if cents <= 0 {
        return Err(ApiError::invalid("Der Betrag muss größer als null sein."));
    }
    if cents > 10_000_000 {
        return Err(ApiError::invalid("Der Betrag ist zu groß."));
    }

    Ok(cents)
}

/// A proposed transfer that helps to settle the group.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Transfer {
    pub from: i64,
    pub to: i64,
    pub amount_cents: i64,
}

#[derive(Debug, Serialize, db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Payment {
    pub id: i64,
    #[db(rename = "from_member")]
    pub from: i64,
    #[db(rename = "to_member")]
    pub to: i64,
    pub amount_cents: i64,
    pub date: String,
    pub created_at: String,
    pub deleted_at: Option<String>,
}

/// The fewest transfers that bring all balances of the group to zero.
pub async fn propose_settlement(group: &Group) -> laravel::Result<Vec<Transfer>> {
    let balances = balances::of_group(group.id).await?;
    let transfers = settle(&balances)?
        .into_iter()
        .map(|transfer| Transfer {
            from: transfer.from,
            to: transfer.to,
            amount_cents: transfer.amount_cents,
        })
        .collect();

    Ok(transfers)
}

pub async fn create(group: &Group, input: &NewPayment, actor: Option<i64>) -> laravel::Result<i64> {
    // Both must be members of this group; ids from elsewhere do not exist here.
    let outsiders = || ApiError::invalid("Zahlende und Empfangende müssen zur Gruppe gehören.");
    let from = members::get(group.id, input.from).await.map_err(|_| outsiders())?;
    let to = members::get(group.id, input.to).await.map_err(|_| outsiders())?;

    let (group_id, from_id, to_id) = (group.id, from.id, to.id);
    let (amount_cents, date, now) = (input.amount_cents, input.date.as_str(), now_iso());
    db::transaction(async |_| {
        let payment_id = db::query!(
            "INSERT INTO payments (group_id, from_member, to_member, amount_cents, date, created_by, created_at)
             VALUES ({group_id}, {from_id}, {to_id}, {amount_cents}, {date}, {actor}, {now}) RETURNING id"
        )
        .insert_returning_id()
        .await?
        .expect("inserted payment id");

        let summary = format!(
            "hat eine Zahlung eingetragen: {} an {}, {}",
            from.name,
            to.name,
            format_euro(amount_cents)
        );
        changes::log(group_id, actor, "payment", payment_id, "created", &summary).await?;

        Ok(payment_id)
    })
    .await
}

pub async fn delete(group: &Group, payment_id: i64, actor: Option<i64>) -> laravel::Result<()> {
    let group_id = group.id;
    let payment = db::query!(
        "SELECT id, from_member, to_member, amount_cents, date, created_at, deleted_at FROM payments
         WHERE id = {payment_id} AND group_id = {group_id}"
    )
    .select_one_as::<Payment>()
    .await?
    .ok_or_else(|| ApiError::new(404, "not_found", "Diese Zahlung gibt es in der Gruppe nicht."))?;
    if payment.deleted_at.is_some() {
        return Ok(());
    }

    let from = members::get(group_id, payment.from).await?;
    let to = members::get(group_id, payment.to).await?;
    let now = now_iso();
    db::transaction(async |_| {
        db::query!("UPDATE payments SET deleted_at = {now} WHERE id = {payment_id}")
            .update()
            .await?;
        let summary = format!(
            "hat die Zahlung von {} an {} über {} gelöscht",
            from.name,
            to.name,
            format_euro(payment.amount_cents)
        );

        changes::log(group_id, actor, "payment", payment_id, "deleted", &summary).await
    })
    .await
}

/// All payments of the group, newest first, deleted ones included.
pub async fn list(group: &Group) -> laravel::Result<Vec<Payment>> {
    let group_id = group.id;
    let payments = db::query!(
        "SELECT id, from_member, to_member, amount_cents, date, created_at, deleted_at FROM payments
         WHERE group_id = {group_id} ORDER BY date DESC, id DESC"
    )
    .select_as::<Payment>()
    .await?;

    Ok(payments)
}
