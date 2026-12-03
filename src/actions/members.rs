//! Members are names with a colour, not accounts.

use laravel::db;
use serde::Serialize;

use crate::actions::changes;
use crate::http::context::Group;
use crate::support::input::Fields;
use crate::support::member_colors::{is_member_color, member_color_name, next_member_color};
use crate::support::time::now_iso;
use crate::support::{ApiError, ApiResult};

#[derive(Debug, Clone, Serialize, db::FromRow)]
pub struct Member {
    pub id: i64,
    pub name: String,
    pub color: String,
    /// False for members that were removed but still appear in old entries.
    pub active: bool,
}

pub struct MemberUpdate {
    pub name: Option<String>,
    pub active: Option<bool>,
    pub color: Option<String>,
}

impl MemberUpdate {
    pub fn parse(fields: &Fields) -> ApiResult<Self> {
        let name = fields.optional_name("name", "Der Name")?;
        let active = match fields.get("active") {
            None => None,
            Some(serde_json::Value::Bool(active)) => Some(*active),
            Some(_) => return Err(crate::support::input::generic()),
        };
        let color = match fields.get("color") {
            None => None,
            Some(serde_json::Value::String(color)) if is_member_color(color) => Some(color.clone()),
            Some(_) => return Err(ApiError::invalid("Diese Farbe steht nicht zur Auswahl.")),
        };

        if name.is_none() && active.is_none() && color.is_none() {
            return Err(ApiError::invalid("Es wurde nichts zum Ändern angegeben."));
        }

        Ok(Self { name, active, color })
    }
}

pub async fn list(group_id: i64) -> laravel::Result<Vec<Member>> {
    let members = db::query!("SELECT id, name, color, active FROM members WHERE group_id = {group_id} ORDER BY id ASC")
        .select_as::<Member>()
        .await?;

    Ok(members)
}

/// A member of this group, or a 404: ids from other groups do not exist here.
pub async fn get(group_id: i64, member_id: i64) -> laravel::Result<Member> {
    let member =
        db::query!("SELECT id, name, color, active FROM members WHERE id = {member_id} AND group_id = {group_id}")
            .select_one_as::<Member>()
            .await?
            .ok_or_else(|| ApiError::new(404, "not_found", "Dieses Mitglied gibt es in der Gruppe nicht."))?;

    Ok(member)
}

pub fn same_name(left: &str, right: &str) -> bool {
    left.to_lowercase() == right.to_lowercase()
}

pub async fn add(group: &Group, name: &str, actor: Option<i64>) -> laravel::Result<Member> {
    let existing = list(group.id).await?;
    let same = existing.iter().find(|member| same_name(&member.name, name)).cloned();
    if same.as_ref().is_some_and(|member| member.active) {
        return Err(ApiError::invalid(format!("„{name}“ gibt es in der Gruppe schon.")).into());
    }

    let group_id = group.id;
    db::transaction(async |_| {
        // Someone who was removed and comes back gets their old entries back.
        if let Some(mut member) = same {
            let member_id = member.id;
            db::query!("UPDATE members SET active = 1 WHERE id = {member_id}")
                .update()
                .await?;
            let summary = format!("hat „{}“ wieder aufgenommen", member.name);
            changes::log(
                group_id,
                actor.or(Some(member.id)),
                "member",
                member.id,
                "reactivated",
                &summary,
            )
            .await?;
            member.active = true;

            return Ok(member);
        }

        let taken: Vec<&str> = existing.iter().map(|member| member.color.as_str()).collect();
        let color = next_member_color(&taken);
        let now = now_iso();
        let member_id = db::query!(
            "INSERT INTO members (group_id, name, color, active, created_at)
             VALUES ({group_id}, {name}, {color}, 1, {now}) RETURNING id"
        )
        .insert_returning_id()
        .await?
        .expect("inserted member id");

        // Someone who adds themselves has no identity yet; the entry is theirs.
        let summary = match actor {
            None => "ist der Gruppe beigetreten".to_owned(),
            Some(_) => format!("hat „{name}“ hinzugefügt"),
        };
        changes::log(
            group_id,
            actor.or(Some(member_id)),
            "member",
            member_id,
            "created",
            &summary,
        )
        .await?;

        Ok(Member {
            id: member_id,
            name: name.to_owned(),
            color: color.to_owned(),
            active: true,
        })
    })
    .await
}

/// Renames, recolours, removes or re-admits a member. Removing deletes a member that has no
/// entries at all; a member with entries is only deactivated, so that old receipts and balances
/// stay correct. Returns the member afterwards, or `None` if it was deleted for good.
pub async fn update(
    group: &Group,
    member_id: i64,
    input: MemberUpdate,
    actor: Option<i64>,
) -> laravel::Result<Option<Member>> {
    let member = get(group.id, member_id).await?;
    let group_id = group.id;

    db::transaction(async |_| {
        let mut current = member.clone();

        if let Some(new_name) = input.name.as_deref().filter(|name| *name != member.name) {
            let taken = list(group_id)
                .await?
                .iter()
                .any(|other| other.id != member.id && same_name(&other.name, new_name));
            if taken {
                return Err(ApiError::invalid(format!("„{new_name}“ gibt es in der Gruppe schon.")).into());
            }

            db::query!("UPDATE members SET name = {new_name} WHERE id = {member_id}")
                .update()
                .await?;
            let summary = format!("hat „{}“ in „{new_name}“ umbenannt", member.name);
            changes::log(group_id, actor, "member", member_id, "renamed", &summary).await?;
            current.name = new_name.to_owned();
        }

        if let Some(color) = input.color.as_deref().filter(|color| *color != member.color) {
            db::query!("UPDATE members SET color = {color} WHERE id = {member_id}")
                .update()
                .await?;
            let summary = format!(
                "hat die Farbe von „{}“ auf {} geändert",
                current.name,
                member_color_name(color)
            );
            changes::log(group_id, actor, "member", member_id, "recolored", &summary).await?;
            current.color = color.to_owned();
        }

        if input.active == Some(false) && current.active {
            let summary = format!("hat „{}“ entfernt", current.name);

            // The actor's own log entries count as entries, so check before logging.
            if !has_entries(member_id).await? && actor != Some(member_id) {
                db::query!("DELETE FROM members WHERE id = {member_id}")
                    .delete()
                    .await?;
                changes::log(group_id, actor, "member", member_id, "deleted", &summary).await?;

                return Ok(None);
            }

            db::query!("UPDATE members SET active = 0 WHERE id = {member_id}")
                .update()
                .await?;
            changes::log(group_id, actor, "member", member_id, "deactivated", &summary).await?;
            current.active = false;
        } else if input.active == Some(true) && !current.active {
            db::query!("UPDATE members SET active = 1 WHERE id = {member_id}")
                .update()
                .await?;
            let summary = format!("hat „{}“ wieder aufgenommen", current.name);
            changes::log(group_id, actor, "member", member_id, "reactivated", &summary).await?;
            current.active = true;
        }

        Ok(Some(current))
    })
    .await
}

/// Does anything in the group still refer to this member?
async fn has_entries(member_id: i64) -> laravel::Result<bool> {
    let count = db::query!(
        "SELECT
            (SELECT COUNT(*) FROM receipts WHERE paid_by = {member_id} OR created_by = {member_id})
          + (SELECT COUNT(*) FROM shares WHERE member_id = {member_id})
          + (SELECT COUNT(*) FROM payments
             WHERE from_member = {member_id} OR to_member = {member_id} OR created_by = {member_id})
          + (SELECT COUNT(*) FROM changes WHERE member_id = {member_id})"
    )
    .scalar::<i64>()
    .await?
    .unwrap_or(0);

    Ok(count > 0)
}
