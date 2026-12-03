use laravel::prelude::*;

use crate::http::handlers::probe_scans;

pub fn routes(route: &mut Router) {
    route.get("/v1/probe/scans", probe_scans::index);
    route.post("/v1/probe/scans", probe_scans::store);

    route.fallback(async || laravel::abort(404));
}
