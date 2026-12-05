use laravel::prelude::*;
use serde_json::json;

use crate::actions::idempotency;
use crate::actions::receipts::{self, ReceiptInput};
use crate::http::context::{GroupContext, id_param, json};
use crate::support::input::Fields;

/// All receipts of the group, newest first, deleted ones included (marked by `deletedAt`).
pub async fn index(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = GroupContext::load(&request, &token).await?;

    Ok(json(json!({ "receipts": receipts::list(&context.group).await? })))
}

/// Saves a receipt with items and shares.
pub async fn store(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = GroupContext::load(&request, &token).await?;
    let key = idempotency::key(&request)?;
    let input = ReceiptInput::parse(&Fields::read(&request)?)?;

    idempotency::once(context.group.id, "receipts", StatusCode::CREATED, key, async || {
        let id = receipts::create(&context.group, &input, context.actor).await?;

        Ok(json!({ "id": id }))
    })
    .await
}

/// The receipt with items, shares and history.
pub async fn show(Params((token, id)): Params<(String, String)>, request: Request) -> laravel::Result<Response> {
    let context = GroupContext::load(&request, &token).await?;

    Ok(json(receipts::get(&context.group, id_param(&id)?).await?))
}

pub async fn update(Params((token, id)): Params<(String, String)>, request: Request) -> laravel::Result<Response> {
    let context = GroupContext::load(&request, &token).await?;
    let id = id_param(&id)?;
    let input = ReceiptInput::parse(&Fields::read(&request)?)?;

    receipts::update(&context.group, id, &input, context.actor).await?;

    Ok(json(receipts::get(&context.group, id).await?))
}

/// Deletes the receipt. A member can restore it later.
pub async fn destroy(Params((token, id)): Params<(String, String)>, request: Request) -> laravel::Result<Response> {
    let context = GroupContext::load(&request, &token).await?;

    receipts::delete(&context.group, id_param(&id)?, context.actor).await?;

    Ok(json(json!({ "ok": true })))
}
