use laravel::prelude::*;
use serde_json::json;

use crate::actions::payments;
use crate::http::context::{GroupContext, json};

/// The fewest transfers that settle all balances.
pub async fn show(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = GroupContext::load(&request, &token).await?;

    Ok(json(
        json!({ "transfers": payments::propose_settlement(&context.group).await? }),
    ))
}
