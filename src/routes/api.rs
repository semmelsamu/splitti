use laravel::prelude::*;

use crate::support::ApiError;

pub fn routes(route: &mut Router) {
    route.fallback(async || -> laravel::Result<()> { Err(ApiError::unknown_endpoint().into()) });
}
