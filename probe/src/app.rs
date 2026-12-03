use laravel::Application;
use laravel::foundation::ApplicationBuilder;
use laravel::http::middleware::TrustHosts;

use crate::routes;

pub fn configure() -> ApplicationBuilder {
    Application::configure()
        .with_migrations(laravel::db::migrations!("database/migrations"))
        .with_schema(laravel::db::schema!("database/schema"))
        .with_routing(|routing, _| {
            routing
                .web(routes::web::routes)
                .api(routes::api::routes)
                .health("/up");
        })
        .with_middleware(|middleware, _| {
            // Reached by IP address, by host name and through the proxy; it never builds absolute URLs...
            middleware.remove::<TrustHosts>();
        })
}

pub fn create() -> Application {
    configure().create()
}
