//! A request that carries an `Idempotency-Key` changes the group once. When the same key comes
//! again in the same group, the server answers what it answered first and creates nothing.
//! The device chooses the key when it queues something on the way.

use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};

use laravel::db;
use laravel::prelude::*;
use serde_json::Value;

use crate::http::context::json;
use crate::support::time::now_iso;
use crate::support::{ApiError, ApiResult};

/// One lock per group and key: the second of two simultaneous requests waits for the first answer.
#[derive(db::FromRow)]
struct Stored {
    status: i64,
    response: String,
}

type Turns = HashMap<(i64, String), Arc<tokio::sync::Mutex<()>>>;

static IN_FLIGHT: LazyLock<Mutex<Turns>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// The key a request carries, if any. A key that is no key is refused instead of ignored.
pub fn key(request: &Request) -> ApiResult<Option<String>> {
    let Some(key) = request.header("idempotency-key") else {
        return Ok(None);
    };

    let key = key.trim();
    let plain = key.bytes().all(|byte| byte.is_ascii_graphic());
    if key.is_empty() || key.len() > 200 || !plain {
        return Err(ApiError::invalid("The request key is invalid."));
    }

    Ok(Some(key.to_owned()))
}

/// Runs `work` and answers with what it returns under `status`. With a key, the server keeps the answer.
/// A repetition gets the kept answer again and `work` does not run. The server does not keep
/// failures, so a device can correct a queued entry and send it again under its key.
pub async fn once<F>(
    group_id: i64,
    endpoint: &str,
    status: StatusCode,
    key: Option<String>,
    work: F,
) -> laravel::Result<Response>
where
    F: AsyncFnOnce() -> laravel::Result<Value>,
{
    let Some(key) = key else {
        return Ok(json(work().await?).with_status(status));
    };

    let lock = IN_FLIGHT
        .lock()
        .expect("idempotency locks")
        .entry((group_id, key.clone()))
        .or_default()
        .clone();
    let result = {
        let _turn = lock.lock().await;
        answer_once(group_id, endpoint, status, &key, work).await
    };

    let mut in_flight = IN_FLIGHT.lock().expect("idempotency locks");
    if Arc::strong_count(&lock) <= 2 {
        in_flight.remove(&(group_id, key));
    }

    result
}

async fn answer_once<F>(
    group_id: i64,
    endpoint: &str,
    status: StatusCode,
    key: &str,
    work: F,
) -> laravel::Result<Response>
where
    F: AsyncFnOnce() -> laravel::Result<Value>,
{
    let stored = db::query!(
        "SELECT status, response FROM idempotency_keys
         WHERE group_id = {group_id} AND endpoint = {endpoint} AND key = {key}"
    )
    .select_one_as::<Stored>()
    .await?;
    if let Some(stored) = stored {
        let body: Value = serde_json::from_str(&stored.response)?;
        let status = u16::try_from(stored.status)
            .ok()
            .and_then(|code| StatusCode::from_u16(code).ok())
            .unwrap_or(status);

        return Ok(json(body)
            .with_status(status)
            .with_header("idempotent-replayed", "true"));
    }

    let body = work().await?;
    let response = body.to_string();
    let (now, code) = (now_iso(), status.as_u16());
    db::query!(
        "INSERT INTO idempotency_keys (group_id, key, endpoint, status, response, created_at)
         VALUES ({group_id}, {key}, {endpoint}, {code}, {response}, {now})"
    )
    .insert()
    .await?;

    Ok(json(body).with_status(status))
}
