//! Groups. A group is reached only through its token.

use laravel::db;
use serde::Serialize;
use serde_json::Value;

use crate::actions::members::{self, Member, same_name};
use crate::actions::{balances, changes, images};
use crate::http::context::Group;
use crate::support::input::{self, Fields};
use crate::support::member_colors::next_member_color;
use crate::support::time::now_iso;
use crate::support::{ApiError, ApiResult};

pub struct NewGroup {
    pub name: String,
    pub own_name: String,
    pub members: Vec<String>,
}

impl NewGroup {
    pub fn parse(fields: &Fields) -> ApiResult<Self> {
        let name = fields.name("name", "Der Name der Gruppe")?;
        let own_name = fields.name("ownName", "Dein Name")?;
        let members = match fields.get("members") {
            None => Vec::new(),
            Some(Value::Array(list)) if list.len() > 30 => {
                return Err(ApiError::invalid("Das sind zu viele Mitglieder."));
            }
            Some(Value::Array(list)) => list
                .iter()
                .map(|value| input::name(Some(value), "Der Name eines Mitglieds"))
                .collect::<ApiResult<Vec<_>>>()?,
            Some(_) => return Err(input::generic()),
        };

        let group = Self {
            name,
            own_name,
            members,
        };
        group.assert_unique_names()?;

        Ok(group)
    }

    fn names(&self) -> Vec<&str> {
        std::iter::once(self.own_name.as_str())
            .chain(self.members.iter().map(String::as_str))
            .collect()
    }

    fn assert_unique_names(&self) -> ApiResult<()> {
        let names = self.names();
        for (index, name) in names.iter().enumerate() {
            if names[..index].iter().any(|earlier| same_name(earlier, name)) {
                return Err(ApiError::invalid(format!("Der Name „{name}“ kommt doppelt vor.")));
            }
        }

        Ok(())
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatedGroup {
    pub token: String,
    pub member_id: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupInfo {
    pub name: String,
    pub created_at: String,
    /// Handle of the group picture, or null without one; it changes with every new picture.
    pub image: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Balance {
    pub member_id: i64,
    /// Positive: the group owes this member. Negative: the member owes the group.
    pub cents: i64,
}

#[derive(Debug, Serialize)]
pub struct GroupState {
    pub group: GroupInfo,
    pub members: Vec<Member>,
    pub balances: Vec<Balance>,
}

/// A long random code; the link with this code is the only key to the group.
fn new_token() -> String {
    laravel::str::random(32)
}

pub async fn create(input: NewGroup) -> laravel::Result<CreatedGroup> {
    let now = now_iso();
    let token = new_token();

    db::transaction(async |_| {
        let name = input.name.as_str();
        let group_id =
            db::query!("INSERT INTO groups (name, token, created_at) VALUES ({name}, {token}, {now}) RETURNING id")
                .insert_returning_id()
                .await?
                .expect("inserted group id");

        let mut colors: Vec<&'static str> = Vec::new();
        let mut creator = None;
        for member_name in input.names() {
            let color = next_member_color(&colors);
            colors.push(color);
            let member_id = db::query!(
                "INSERT INTO members (group_id, name, color, active, created_at)
                 VALUES ({group_id}, {member_name}, {color}, 1, {now}) RETURNING id"
            )
            .insert_returning_id()
            .await?
            .expect("inserted member id");
            creator.get_or_insert(member_id);
        }

        let member_id = creator.expect("a group has at least its creator");
        changes::log(
            group_id,
            Some(member_id),
            "group",
            group_id,
            "created",
            "hat die Gruppe erstellt",
        )
        .await?;

        Ok(CreatedGroup {
            token: token.clone(),
            member_id,
        })
    })
    .await
}

/// What the client gets to know about a group.
pub fn info(group: &Group) -> GroupInfo {
    GroupInfo {
        name: group.name.clone(),
        created_at: group.created_at.clone(),
        image: images::group_image_version(group.image_path.as_deref()),
    }
}

/// The group, its members and their balances.
pub async fn state(group: &Group) -> laravel::Result<GroupState> {
    let balances = balances::of_group(group.id)
        .await?
        .into_iter()
        .map(|(member_id, cents)| Balance { member_id, cents })
        .collect();

    Ok(GroupState {
        group: info(group),
        members: members::list(group.id).await?,
        balances,
    })
}

pub async fn rename(group: &Group, new_name: &str, actor: Option<i64>) -> laravel::Result<()> {
    if new_name == group.name {
        return Ok(());
    }

    let group_id = group.id;
    db::transaction(async |_| {
        db::query!("UPDATE groups SET name = {new_name} WHERE id = {group_id}")
            .update()
            .await?;
        let summary = format!("hat die Gruppe in „{new_name}“ umbenannt");

        changes::log(group_id, actor, "group", group_id, "renamed", &summary).await
    })
    .await
}

/// Sets or replaces the picture of the group. Returns the group as it is afterwards.
pub async fn set_image(group: &Group, image: Vec<u8>, actor: Option<i64>) -> laravel::Result<Group> {
    // The file is written first: if that fails, the database still points to the old one.
    let image_path = images::save_group_image(group.id, image).await?;

    let group_id = group.id;
    let stored = image_path.as_str();
    db::transaction(async |_| {
        db::query!("UPDATE groups SET image_path = {stored} WHERE id = {group_id}")
            .update()
            .await?;

        changes::log(
            group_id,
            actor,
            "group",
            group_id,
            "image_set",
            "hat das Gruppenbild geändert",
        )
        .await
    })
    .await?;

    if let Some(old) = &group.image_path {
        images::remove_stored(old);
    }

    Ok(Group {
        image_path: Some(image_path),
        ..group.clone()
    })
}

pub async fn remove_image(group: &Group, actor: Option<i64>) -> laravel::Result<Group> {
    let Some(old) = &group.image_path else {
        return Ok(group.clone());
    };

    let group_id = group.id;
    db::transaction(async |_| {
        db::query!("UPDATE groups SET image_path = NULL WHERE id = {group_id}")
            .update()
            .await?;

        changes::log(
            group_id,
            actor,
            "group",
            group_id,
            "image_removed",
            "hat das Gruppenbild entfernt",
        )
        .await
    })
    .await?;
    images::remove_stored(old);

    Ok(Group {
        image_path: None,
        ..group.clone()
    })
}
