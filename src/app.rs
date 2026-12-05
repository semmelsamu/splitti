use laravel::Application;
use laravel::foundation::ApplicationBuilder;
use laravel::http::middleware::{ConvertEmptyStringsToNull, TrimStrings, TrustHosts};

use crate::routes;
use crate::support::api_error;

pub fn configure() -> ApplicationBuilder {
    Application::configure()
        .with_migrations(laravel::db::migrations!("database/migrations"))
        .with_schema(laravel::db::schema!("database/schema"))
        .with_routing(|routing, _| {
            routing
                .api(routes::api::routes)
                .api_prefix("/api/v1")
                .routes(routes::app::routes)
                .health("/up");
        })
        .with_errors(|errors, _| api_error::register(errors))
        .with_middleware(|middleware, _| {
            // The server is reached by IP address, by host name and through the proxy. It never builds absolute URLs.
            middleware.remove::<TrustHosts>();
            // The API validates its JSON itself and answers in English.
            middleware.remove::<TrimStrings>();
            middleware.remove::<ConvertEmptyStringsToNull>();
        })
}

pub fn create() -> Application {
    configure().create()
}
