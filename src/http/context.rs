use laravel::db;
use laravel::http::middleware::Timeout;
use laravel::prelude::*;
use serde::Serialize;

use crate::support::{ApiError, ApiResult};

/// A group as the database holds it.
#[derive(Debug, Clone, db::FromRow)]
pub struct Group {
    pub id: i64,
    pub name: String,
    pub token: String,
    pub created_at: String,
    pub image_path: Option<String>,
}

/// What every endpoint below `/groups/{token}` works with. The link code in the path is the
/// only credential; everything a handler touches must be checked against `group.id`.
pub struct GroupContext {
    pub group: Group,
    /// The member this device acts as, if it named one that belongs to the group.
    pub actor: Option<i64>,
}

impl GroupContext {
    pub async fn load(request: &Request, token: &str) -> laravel::Result<Self> {
        let group = db::query!("SELECT id, name, token, created_at, image_path FROM groups WHERE token = {token}")
            .select_one_as::<Group>()
            .await?
            .ok_or_else(ApiError::unknown_group)?;

        let actor = match member_header(request) {
            Some(member_id) => {
                let group_id = group.id;
                db::query!("SELECT id FROM members WHERE id = {member_id} AND group_id = {group_id}")
                    .scalar::<i64>()
                    .await?
            }
            None => None,
        };

        Ok(Self { group, actor })
    }
}

fn member_header(request: &Request) -> Option<i64> {
    request
        .header("x-splitti-member")?
        .trim()
        .parse::<i64>()
        .ok()
        .filter(|id| *id > 0)
}

/// A positive id from the path; anything else does not exist.
pub fn id_param(value: &str) -> ApiResult<i64> {
    value
        .parse::<i64>()
        .ok()
        .filter(|id| *id > 0)
        .ok_or_else(ApiError::not_found)
}

/// A JSON answer that nothing in between may keep.
pub fn json<T: Serialize>(value: T) -> Response {
    Json(value).with_header("cache-control", "no-store")
}

pub fn created<T: Serialize>(value: T) -> Response {
    (StatusCode::CREATED, Json(value)).with_header("cache-control", "no-store")
}

/// The recognition of a receipt takes longer than the framework allows a request by default.
pub fn scan_timeout() -> Timeout {
    Timeout::after(3.minutes())
}
