use laravel::testing::prelude::*;

#[laravel::test]
async fn the_server_is_up(app: Application) {
    app.get("/up").await.assert_ok();
}

#[laravel::test]
async fn app_paths_get_the_shell_without_cookies(app: Application) {
    let response = app.get("/g/abc/scan").await;

    response.assert_ok().assert_header_missing("set-cookie");
}

#[laravel::test]
async fn unknown_api_paths_answer_with_json(app: Application) {
    let expected = json!({ "error": "not_found", "message": "Diesen Endpunkt gibt es nicht." });

    app.get("/api/v1/nothing-here")
        .await
        .assert_not_found()
        .assert_json(expected.clone());
    app.get("/api/nothing-here")
        .await
        .assert_not_found()
        .assert_json(expected.clone());
    app.post("/api/v1/nothing-here")
        .await
        .assert_not_found()
        .assert_json(expected);
}
