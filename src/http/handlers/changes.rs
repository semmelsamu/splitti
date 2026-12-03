use laravel::prelude::*;
use serde_json::json;

use crate::actions::{changes, payments};
use crate::http::context::{GroupContext, json};

/// The change log of the group, newest first. The payments come along, because the log is where
/// a payment is deleted again.
pub async fn index(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = GroupContext::load(&request, &token).await?;

    Ok(json(json!({
        "changes": changes::list(context.group.id).await?,
        "payments": payments::list(&context.group).await?,
    })))
}
