use laravel::prelude::*;
use serde_json::json;

use crate::actions::idempotency;
use crate::actions::payments::{self, NewPayment};
use crate::http::context::{GroupContext, id_param, json};
use crate::support::input::Fields;

/// Enters a payment between two members.
pub async fn store(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = GroupContext::load(&request, &token).await?;
    let key = idempotency::key(&request)?;
    let input = NewPayment::parse(&Fields::read(&request)?)?;

    idempotency::once(context.group.id, "payments", StatusCode::CREATED, key, async || {
        let id = payments::create(&context.group, &input, context.actor).await?;

        Ok(json!({ "id": id }))
    })
    .await
}

pub async fn destroy(Params((token, id)): Params<(String, String)>, request: Request) -> laravel::Result<Response> {
    let context = GroupContext::load(&request, &token).await?;

    payments::delete(&context.group, id_param(&id)?, context.actor).await?;

    Ok(json(json!({ "ok": true })))
}
