//! The change log of a group: who changed what and when. Because everybody with the link may
//! change everything, every write leaves a line here.

use laravel::db;
use serde::Serialize;

use crate::support::time::now_iso;

#[derive(Debug, Clone, Serialize, db::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub id: i64,
    pub member_id: Option<i64>,
    pub at: String,
    pub entity: String,
    pub entity_id: i64,
    pub action: String,
    pub summary: String,
}

/// Adds a line. `summary` is an English sentence without a subject. The app puts the member's name in front.
pub async fn log(
    group_id: i64,
    member_id: Option<i64>,
    entity: &str,
    entity_id: i64,
    action: &str,
    summary: &str,
) -> laravel::Result<()> {
    let at = now_iso();

    db::query!(
        "INSERT INTO changes (group_id, member_id, at, entity, entity_id, action, summary)
         VALUES ({group_id}, {member_id}, {at}, {entity}, {entity_id}, {action}, {summary})"
    )
    .insert()
    .await?;

    Ok(())
}

/// The newest changes of the group first.
pub async fn list(group_id: i64) -> laravel::Result<Vec<Change>> {
    let changes = db::query!(
        "SELECT id, member_id, at, entity, entity_id, action, summary FROM changes
         WHERE group_id = {group_id} ORDER BY id DESC LIMIT 200"
    )
    .select_as::<Change>()
    .await?;

    Ok(changes)
}

/// The history of one receipt, oldest first.
pub async fn of_receipt(group_id: i64, receipt_id: i64) -> laravel::Result<Vec<Change>> {
    let changes = db::query!(
        "SELECT id, member_id, at, entity, entity_id, action, summary FROM changes
         WHERE group_id = {group_id} AND entity = 'receipt' AND entity_id = {receipt_id} ORDER BY id ASC"
    )
    .select_as::<Change>()
    .await?;

    Ok(changes)
}
