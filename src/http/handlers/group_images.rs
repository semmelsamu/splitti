use laravel::prelude::*;
use serde_json::json;

use crate::actions::{groups, images};
use crate::http::context::{GroupContext, json};
use crate::support::ApiError;

#[laravel::query]
pub struct Version {
    v: Option<String>,
}

/// The picture of the group, a square JPEG. The app asks with `?v=<handle>`; a new picture has a
/// new handle, so each address can be kept by the browser for good.
pub async fn show(
    Params(token): Params<String>,
    Query(version): Query<Version>,
    request: Request,
) -> laravel::Result<Response> {
    let context = GroupContext::load(&request, &token).await?;
    let Some(path) = context.group.image_path.as_deref() else {
        return Err(ApiError::new(404, "not_found", "Diese Gruppe hat kein Bild.").into());
    };

    let body = images::read_stored(path)?;
    // An address without the current handle may show another picture tomorrow.
    let current = version.v.is_some() && version.v == images::group_image_version(Some(path));
    let caching = if current {
        "private, max-age=31536000, immutable"
    } else {
        "no-cache"
    };

    Ok(body.with_headers([("content-type", "image/jpeg"), ("cache-control", caching)]))
}

/// Sets or replaces the picture; the image itself is the request body.
pub async fn update(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = GroupContext::load(&request, &token).await?;
    let image = images::uploaded_image(&request)?;

    let group = groups::set_image(&context.group, image, context.actor).await?;

    Ok(json(json!({ "group": groups::info(&group) })))
}

/// Back to no picture.
pub async fn destroy(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = GroupContext::load(&request, &token).await?;

    let group = groups::remove_image(&context.group, context.actor).await?;

    Ok(json(json!({ "group": groups::info(&group) })))
}
