use laravel::prelude::*;

use crate::actions::receipts;
use crate::http::context::{GroupContext, id_param, json};

/// Restores a deleted receipt.
pub async fn store(Params((token, id)): Params<(String, String)>, request: Request) -> laravel::Result<Response> {
    let context = GroupContext::load(&request, &token).await?;
    let id = id_param(&id)?;

    receipts::restore(&context.group, id, context.actor).await?;

    Ok(json(receipts::get(&context.group, id).await?))
}
