use laravel::http::middleware::PreventRequestForgery;
use laravel::prelude::*;

use crate::http::handlers::app_shell;

pub fn routes(route: &mut Router) {
    route.get("/", app_shell::show);

    route
        .fallback(app_shell::show)
        .without_middleware::<PreventRequestForgery>();
}
