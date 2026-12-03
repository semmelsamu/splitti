//! Ported from `core-balances.test.ts`.

mod common;

use std::collections::BTreeMap;

use common::{Checksum, seeded};
use splitti_core::{BalancePayment, BalanceReceipt, SplitItem, compute_balances};

fn item(amount_cents: i64, member_ids: &[i64]) -> SplitItem {
    SplitItem::new(amount_cents, member_ids)
}

fn receipt(paid_by: i64, rotation: u64, items: &[SplitItem]) -> BalanceReceipt {
    BalanceReceipt {
        paid_by,
        rotation,
        items: items.to_vec(),
    }
}

fn balances(pairs: &[(i64, i64)]) -> BTreeMap<i64, i64> {
    pairs.iter().copied().collect()
}

fn sum_of(balances: &BTreeMap<i64, i64>) -> i64 {
    balances.values().sum()
}

#[test]
fn is_zero_for_everyone_in_an_empty_group() {
    assert_eq!(
        compute_balances(&[1, 2, 3], &[], &[]).unwrap(),
        balances(&[(1, 0), (2, 0), (3, 0)])
    );
}

#[test]
fn is_what_someone_paid_minus_their_share() {
    // Karl pays 40,00 for four people: he is owed 30,00, the others owe 10,00 each.
    let result = compute_balances(&[1, 2, 3, 4], &[receipt(2, 0, &[item(4000, &[1, 2, 3, 4])])], &[]).unwrap();
    assert_eq!(result, balances(&[(1, -1000), (2, 3000), (3, -1000), (4, -1000)]));
}

#[test]
fn leaves_a_payer_who_bears_everything_themselves_at_zero() {
    let result = compute_balances(&[1, 2], &[receipt(1, 0, &[item(500, &[1])])], &[]).unwrap();
    assert_eq!(result[&1], 0);
    assert_eq!(result[&2], 0);
}

#[test]
fn adds_up_several_receipts() {
    let receipts = [
        receipt(1, 0, &[item(1000, &[1, 2])]),
        receipt(2, 1, &[item(600, &[1, 2, 3])]),
    ];
    // 1: +1000 − 500 − 200 = +300; 2: +600 − 500 − 200 = −100; 3: −200
    assert_eq!(
        compute_balances(&[1, 2, 3], &receipts, &[]).unwrap(),
        balances(&[(1, 300), (2, -100), (3, -200)])
    );
}

#[test]
fn a_payment_moves_the_balance_of_both_people_towards_zero() {
    let receipts = [receipt(1, 0, &[item(1000, &[1, 2])])];
    let payments = [BalancePayment {
        from: 2,
        to: 1,
        amount_cents: 500,
    }];
    assert_eq!(
        compute_balances(&[1, 2], &receipts, &payments).unwrap(),
        balances(&[(1, 0), (2, 0)])
    );
}

#[test]
fn a_payment_that_is_too_large_turns_the_debt_around() {
    let payments = [BalancePayment {
        from: 2,
        to: 1,
        amount_cents: 700,
    }];
    assert_eq!(
        compute_balances(&[1, 2], &[], &payments).unwrap(),
        balances(&[(1, -700), (2, 700)])
    );
}

#[test]
fn ignores_positions_that_nobody_bears() {
    let receipts = [receipt(1, 0, &[item(1000, &[1, 2]), item(333, &[])])];
    assert_eq!(
        compute_balances(&[1, 2], &receipts, &[]).unwrap(),
        balances(&[(1, 500), (2, -500)])
    );
}

#[test]
fn includes_people_who_are_no_longer_in_the_member_list_but_appear_in_old_receipts() {
    let result = compute_balances(&[1], &[receipt(1, 0, &[item(300, &[1, 9])])], &[]).unwrap();
    assert_eq!(result[&9], -150);
    assert_eq!(sum_of(&result), 0);
}

#[test]
fn uses_the_rotation_of_each_receipt_for_the_odd_cent() {
    let items = [item(100, &[1, 2, 3])];
    let first = compute_balances(&[1, 2, 3], &[receipt(1, 0, &items)], &[]).unwrap();
    let second = compute_balances(&[1, 2, 3], &[receipt(1, 1, &items)], &[]).unwrap();
    assert_eq!(first[&2], -33);
    assert_eq!(second[&2], -34);
}

#[test]
fn always_adds_up_to_zero_random_groups_receipts_and_payments() {
    let mut random = seeded(4711);
    let mut checksum = Checksum::new();
    for round in 0..300 {
        let members: Vec<i64> = (1..=random.int(1, 8)).collect();
        let last = members.len() as i64 - 1;
        let receipts: Vec<BalanceReceipt> = (0..random.int(0, 12) as u64)
            .map(|rotation| BalanceReceipt {
                paid_by: members[random.int(0, last) as usize],
                rotation,
                items: (0..random.int(1, 10))
                    .map(|_| SplitItem {
                        amount_cents: random.int(-200, 5000),
                        member_ids: if random.next() < 0.1 {
                            Vec::new()
                        } else {
                            random.subset(&members)
                        },
                    })
                    .collect(),
            })
            .collect();
        let payments: Vec<BalancePayment> = (0..random.int(0, 6))
            .map(|_| BalancePayment {
                from: members[random.int(0, last) as usize],
                to: members[random.int(0, last) as usize],
                amount_cents: random.int(1, 5000),
            })
            .collect();
        let result = compute_balances(&members, &receipts, &payments).unwrap();
        // Whole cents are guaranteed by the type.
        assert_eq!(sum_of(&result), 0, "round {round}");
        for (member, cents) in result {
            checksum.mix(member);
            checksum.mix(cents);
        }
    }
    // Not in the original: the same 300 rounds run through legacy/src/core/balances.ts give this checksum.
    assert_eq!(checksum.0, 3_722_895_849);
}
