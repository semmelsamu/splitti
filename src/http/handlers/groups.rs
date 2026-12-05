use laravel::prelude::*;
use serde_json::json;

use crate::actions::groups::{self, NewGroup};
use crate::http::context::{GroupContext, created, json};
use crate::support::input::Fields;

/// Creates a group with its name, the creator's own name and further members.
pub async fn store(request: Request) -> laravel::Result<Response> {
    let input = NewGroup::parse(&Fields::read(&request)?)?;

    Ok(created(groups::create(input).await?))
}

/// The group, its members and their balances. This is also the "last state" a device keeps for away mode.
pub async fn show(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = GroupContext::load(&request, &token).await?;

    Ok(json(groups::state(&context.group).await?))
}

/// Renames the group.
pub async fn update(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let mut context = GroupContext::load(&request, &token).await?;
    let name = Fields::read(&request)?.name("name", "The group name")?;

    groups::rename(&context.group, &name, context.actor).await?;
    context.group.name = name;

    Ok(json(json!({ "group": groups::info(&context.group) })))
}
