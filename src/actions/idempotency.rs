//! A request that carries an `Idempotency-Key` changes the group once. When the same key comes
//! again in the same group, the server answers what it answered first and creates nothing.
//! The device chooses the key when it queues something on the way.

use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};

use laravel::db;
use laravel::prelude::*;
use serde_json::Value;

use crate::http::context::created;
use crate::support::time::now_iso;
use crate::support::{ApiError, ApiResult};

/// One lock per group and key: the second of two simultaneous requests waits for the first answer.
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
        return Err(ApiError::invalid("Der Schlüssel der Anfrage ist ungültig."));
    }

    Ok(Some(key.to_owned()))
}

/// Runs `work` and answers with what it returns, as `201 Created`. With a key, the answer is kept;
/// a repetition gets the kept answer again and `work` does not run. Failures are not
/// kept, so a queued entry can be corrected and sent again under its key.
pub async fn once<F>(group_id: i64, endpoint: &str, key: Option<String>, work: F) -> laravel::Result<Response>
where
    F: AsyncFnOnce() -> laravel::Result<Value>,
{
    let Some(key) = key else {
        return Ok(created(work().await?));
    };

    let lock = IN_FLIGHT
        .lock()
        .expect("idempotency locks")
        .entry((group_id, key.clone()))
        .or_default()
        .clone();
    let result = {
        let _turn = lock.lock().await;
        answer_once(group_id, endpoint, &key, work).await
    };

    let mut in_flight = IN_FLIGHT.lock().expect("idempotency locks");
    if Arc::strong_count(&lock) <= 2 {
        in_flight.remove(&(group_id, key));
    }

    result
}

async fn answer_once<F>(group_id: i64, endpoint: &str, key: &str, work: F) -> laravel::Result<Response>
where
    F: AsyncFnOnce() -> laravel::Result<Value>,
{
    let stored = db::query!(
        "SELECT response FROM idempotency_keys
         WHERE group_id = {group_id} AND endpoint = {endpoint} AND key = {key}"
    )
    .scalar::<String>()
    .await?;
    if let Some(stored) = stored {
        let body: Value = serde_json::from_str(&stored)?;

        return Ok(created(body).with_header("idempotent-replayed", "true"));
    }

    let body = work().await?;
    let response = body.to_string();
    let now = now_iso();
    db::query!(
        "INSERT INTO idempotency_keys (group_id, key, endpoint, status, response, created_at)
         VALUES ({group_id}, {key}, {endpoint}, 201, {response}, {now})"
    )
    .insert()
    .await?;

    Ok(created(body))
}
