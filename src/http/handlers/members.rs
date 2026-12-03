use laravel::prelude::*;
use serde_json::json;

use crate::actions::members::{self, MemberUpdate};
use crate::http::context::{GroupContext, created, id_param, json};
use crate::support::input::Fields;

pub async fn store(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = GroupContext::load(&request, &token).await?;
    let name = Fields::read(&request)?.name("name", "Der Name")?;

    let member = members::add(&context.group, &name, context.actor).await?;

    Ok(created(json!({ "member": member })))
}

/// Renames a member, changes its colour, removes it or takes it back. Removing deletes a member
/// without any entries and deactivates one with entries.
pub async fn update(Params((token, id)): Params<(String, String)>, request: Request) -> laravel::Result<Response> {
    let context = GroupContext::load(&request, &token).await?;
    let input = MemberUpdate::parse(&Fields::read(&request)?)?;

    let member = members::update(&context.group, id_param(&id)?, input, context.actor).await?;

    Ok(json(json!({ "member": member })))
}
