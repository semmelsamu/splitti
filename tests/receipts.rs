use laravel::testing::prelude::*;

struct Group {
    token: String,
    members: Vec<i64>,
}

async fn group(app: &Application, names: &[&str]) -> Group {
    let created = app
        .post("/api/v1/groups")
        .json(json!({ "name": "WG", "ownName": names[0], "members": names[1..] }))
        .await;
    created.assert_created();
    let token = created.json()["token"].as_str().unwrap().to_owned();

    let state = app.get(format!("/api/v1/groups/{token}")).await;
    let members = state.json()["members"]
        .as_array()
        .unwrap()
        .iter()
        .map(|member| member["id"].as_i64().unwrap())
        .collect();

    Group { token, members }
}

fn receipt(paid_by: i64, member_ids: &[i64], cents: i64) -> serde_json::Value {
    json!({
        "paidBy": paid_by,
        "date": "2026-11-07",
        "merchant": "Kaufland",
        "source": "manual",
        "detectedTotalCents": null,
        "items": [{ "label": "Einkauf", "amountCents": cents, "kind": "item", "memberIds": member_ids }],
    })
}

#[laravel::test]
async fn a_receipt_moves_the_balances_and_the_odd_cent_goes_to_one_member(app: Application) {
    let group = group(&app, &["Samu", "Karl", "Rosi"]).await;
    let [samu, karl, rosi] = group.members[..] else {
        panic!("three members")
    };

    app.post(format!("/api/v1/groups/{}/receipts", group.token))
        .json(receipt(samu, &group.members, 1000))
        .await
        .assert_created();

    app.get(format!("/api/v1/groups/{}", group.token))
        .await
        .assert_ok()
        .assert_json(json!({ "balances": [
            { "memberId": samu, "cents": 666 },
            { "memberId": karl, "cents": -333 },
            { "memberId": rosi, "cents": -333 },
        ] }));
}

#[laravel::test]
async fn the_same_idempotency_key_saves_one_receipt(app: Application) {
    let group = group(&app, &["Samu", "Karl"]).await;
    let url = format!("/api/v1/groups/{}/receipts", group.token);
    let body = receipt(group.members[0], &group.members, 500);

    let first = app
        .post(&url)
        .header("idempotency-key", "entry-1")
        .json(body.clone())
        .await;
    first.assert_created();
    let again = app.post(&url).header("idempotency-key", "entry-1").json(body).await;
    again.assert_created().assert_header("idempotent-replayed", "true");

    assert_eq!(first.json()["id"], again.json()["id"]);
    app.assert_database_count("receipts", 1).await;
    app.assert_database_count("idempotency_keys", 1).await;
}

#[laravel::test]
async fn receipts_of_another_group_do_not_exist(app: Application) {
    let mine = group(&app, &["Samu", "Karl"]).await;
    let other = group(&app, &["Toni", "Rosi"]).await;
    let saved = app
        .post(format!("/api/v1/groups/{}/receipts", mine.token))
        .json(receipt(mine.members[0], &mine.members, 500))
        .await;
    let id = saved.json()["id"].as_i64().unwrap();
    let foreign = format!("/api/v1/groups/{}/receipts/{id}", other.token);

    app.get(&foreign).await.assert_not_found();
    app.delete(&foreign).await.assert_not_found();
    app.post(format!("{foreign}/restore")).await.assert_not_found();
    app.put(&foreign)
        .json(receipt(other.members[0], &other.members, 1))
        .await
        .assert_not_found()
        .assert_json(json!({ "error": "not_found", "message": "Diesen Beleg gibt es in der Gruppe nicht." }));

    // Members of another group are no members here, neither as payer nor in a share.
    app.post(format!("/api/v1/groups/{}/receipts", other.token))
        .json(receipt(mine.members[0], &other.members, 500))
        .await
        .assert_status(400)
        .assert_json(json!({ "error": "invalid", "message": "Wer bezahlt hat, gehört nicht zur Gruppe." }));
}

#[laravel::test]
async fn the_list_counts_positions_and_what_is_still_to_be_split(app: Application) {
    let group = group(&app, &["Samu", "Karl"]).await;
    let [samu, karl] = group.members[..] else {
        panic!("two members")
    };

    let saved = app
        .post(format!("/api/v1/groups/{}/receipts", group.token))
        .json(json!({
            "paidBy": karl,
            "date": "2026-11-10",
            "merchant": "REWE",
            "source": "manual",
            "detectedTotalCents": null,
            "items": [
                { "label": "Käse", "amountCents": 249, "kind": "item", "memberIds": [samu, karl] },
                { "label": "Süßes", "amountCents": 199, "kind": "item", "memberIds": [] },
                { "label": "Pfand", "amountCents": 25, "kind": "deposit", "memberIds": [] },
            ],
        }))
        .await;
    saved.assert_created();

    app.get(format!("/api/v1/groups/{}/receipts", group.token))
        .await
        .assert_ok()
        .assert_json(json!({ "receipts": [{ "itemCount": 3, "openCount": 2, "totalCents": 473 }] }));
}
