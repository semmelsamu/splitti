use laravel::testing::prelude::*;

#[laravel::test]
async fn removing_a_member_without_entries_deletes_it(app: Application) {
    let group = app
        .post("/api/v1/groups")
        .json(json!({ "name": "Flat", "ownName": "Samu", "members": ["Karl"] }))
        .await;
    group.assert_created();
    let token = group.json()["token"].as_str().unwrap().to_owned();
    let creator = group.json()["memberId"].as_i64().unwrap();

    let members = app.get(format!("/api/v1/groups/{token}")).await.json()["members"].clone();
    let karl = members[1]["id"].as_i64().unwrap();

    app.patch(format!("/api/v1/groups/{token}/members/{karl}"))
        .header("x-splitti-member", creator.to_string())
        .json(json!({ "active": false }))
        .await
        .assert_ok()
        .assert_json(json!({ "member": null }));

    app.get(format!("/api/v1/groups/{token}"))
        .await
        .assert_json_count_at("members", 1);
}
