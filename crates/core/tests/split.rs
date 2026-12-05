//! Ported from `core-split.test.ts`.

mod common;

use std::collections::{BTreeMap, BTreeSet};

use common::{Checksum, Seeded, seeded};
use splitti_core::{Error, SplitItem, assigned_total, split_receipt};

const DU: i64 = 1;
const KARL: i64 = 2;
const ROSI: i64 = 3;
const VIERTE: i64 = 4;

fn item(amount_cents: i64, member_ids: &[i64]) -> SplitItem {
    SplitItem::new(amount_cents, member_ids)
}

/// The worked example from docs/split-rules.md: receipt A, 11,63 €.
fn receipt_a() -> Vec<SplitItem> {
    vec![
        item(279, &[DU, ROSI]),               // KLC.Nougat Pockets
        item(95, &[DU]),                      // KVeg.No Milk
        item(300, &[DU, KARL, ROSI, VIERTE]), // Barilla Girandole
        item(200, &[DU, KARL]),               // Hauchgenuss vegan
        item(100, &[KARL]),                   // Salami vegan
        item(189, &[DU, KARL]),               // KLC.Käseaufschnitt
    ]
}

fn split(items: &[SplitItem], rotation: u64) -> BTreeMap<i64, i64> {
    split_receipt(items, rotation).expect("split")
}

fn shares(pairs: &[(i64, i64)]) -> BTreeMap<i64, i64> {
    pairs.iter().copied().collect()
}

fn sum_of(shares: &BTreeMap<i64, i64>) -> i64 {
    shares.values().sum()
}

/// Exact share of every member as a fraction (numerator, denominator), computed
/// independently of the implementation.
fn exact_shares(items: &[SplitItem]) -> BTreeMap<i64, (i128, i128)> {
    fn gcd(a: i128, b: i128) -> i128 {
        if b == 0 { a.abs() } else { gcd(b, a % b) }
    }
    let mut shares: BTreeMap<i64, (i128, i128)> = BTreeMap::new();
    for item in items {
        let members: BTreeSet<i64> = item.member_ids.iter().copied().collect();
        let n = members.len() as i128;
        for member in members {
            let (old_num, old_den) = shares.get(&member).copied().unwrap_or((0, 1));
            let num = old_num * n + i128::from(item.amount_cents) * old_den;
            let den = old_den * n;
            let divisor = match gcd(num, den) {
                0 => 1,
                divisor => divisor,
            };
            shares.insert(member, (num / divisor, den / divisor));
        }
    }
    shares
}

fn random_receipt(random: &mut Seeded) -> Vec<SplitItem> {
    let members: Vec<i64> = (1..=random.int(1, 8)).collect();
    (0..random.int(1, 20))
        .map(|_| {
            // Mostly prices, now and then a negative amount (returned deposit, discount).
            let amount_cents = if random.next() < 0.1 {
                -random.int(1, 500)
            } else {
                random.int(1, 5000)
            };
            SplitItem {
                amount_cents,
                member_ids: random.subset(&members),
            }
        })
        .collect()
}

fn random_receipts() -> Vec<Vec<SplitItem>> {
    let mut random = seeded(20_261_112);
    (0..500).map(|_| random_receipt(&mut random)).collect()
}

// worked example from docs/split-rules.md (receipt A, 11,63 €)

#[test]
fn receipt_a_gives_du_504_and_the_fourth_person_075_in_every_case() {
    for rotation in [0, 1, 2, 3, 4, 5] {
        let shares = split(&receipt_a(), rotation);
        assert_eq!(shares[&DU], 504);
        assert_eq!(shares[&VIERTE], 75);
    }
}

#[test]
fn receipt_a_gives_the_leftover_cent_to_karl_or_rosi_who_have_the_same_remainder() {
    let mut outcomes = BTreeSet::new();
    for rotation in [0, 1, 2, 3] {
        let shares = split(&receipt_a(), rotation);
        outcomes.insert(format!("{}/{}", shares[&KARL], shares[&ROSI]));
    }
    assert_eq!(outcomes.into_iter().collect::<Vec<_>>(), ["369/215", "370/214"]);
}

#[test]
fn receipt_a_adds_up_to_1163_in_both_cases() {
    for rotation in [0, 1, 2, 3] {
        assert_eq!(sum_of(&split(&receipt_a(), rotation)), 1163);
    }
}

#[test]
fn receipt_a_matches_the_exact_shares() {
    // 5,04 / 3,695 / 2,145 / 0,75
    let exact = exact_shares(&receipt_a());
    let as_cents = |member: i64| {
        let (num, den) = exact[&member];
        num as f64 / den as f64
    };
    assert_eq!(as_cents(DU), 504.0);
    assert_eq!(as_cents(KARL), 369.5);
    assert_eq!(as_cents(ROSI), 214.5);
    assert_eq!(as_cents(VIERTE), 75.0);
}

// splitReceipt

#[test]
fn splits_a_position_equally() {
    let shares = split(&[item(4000, &[1, 2, 3, 4])], 0);
    assert_eq!(
        shares.into_iter().collect::<Vec<_>>(),
        [(1, 1000), (2, 1000), (3, 1000), (4, 1000)]
    );
}

#[test]
fn gives_a_position_with_one_member_to_that_member_in_full() {
    assert_eq!(split(&[item(95, &[7])], 0), shares(&[(7, 95)]));
}

#[test]
fn lets_nobody_bear_a_position_without_members() {
    let result = split(&[item(100, &[1, 2]), item(999, &[])], 0);
    assert_eq!(result, shares(&[(1, 50), (2, 50)]));
}

#[test]
fn returns_nothing_when_nothing_is_assigned() {
    assert_eq!(split(&[], 0), shares(&[]));
    assert_eq!(split(&[item(100, &[])], 0), shares(&[]));
}

#[test]
fn rounds_once_per_receipt_not_per_position() {
    // Three items of one cent shared by three people: one cent each,
    // not a full cent to the same person three times.
    let items: Vec<SplitItem> = (0..3).map(|_| item(1, &[1, 2, 3])).collect();
    assert_eq!(split(&items, 0), shares(&[(1, 1), (2, 1), (3, 1)]));
}

#[test]
fn hands_out_the_leftover_cent_when_all_remainders_are_equal() {
    let result = split(&[item(100, &[1, 2, 3]), item(100, &[1, 2]), item(1, &[3])], 0);
    assert_eq!(sum_of(&result), 201);
    // Exact: 83,33… / 83,33… / 34,33…: all three have the remainder 1/3 and one
    // cent is left. With rotation 0 it goes to the first member.
    assert_eq!(result, shares(&[(1, 84), (2, 83), (3, 34)]));
}

#[test]
fn gives_the_leftover_cent_to_the_largest_remainder_whoever_is_first_in_turn() {
    // 1: 0,50, 2: 0,50 + 0,333…, 3: 0,333…, 4: 0,333… → one cent left, member 2
    // has the largest remainder (0,833…).
    let items = [item(1, &[1, 2]), item(1, &[2, 3, 4])];
    for rotation in [0, 1, 2, 3] {
        let shares = split(&items, rotation);
        assert_eq!(sum_of(&shares), 2);
        assert_eq!(shares[&2], 1, "rotation {rotation}");
    }
}

#[test]
fn rotates_ties_from_receipt_to_receipt() {
    let items = [item(100, &[1, 2, 3])];
    let lucky: Vec<Option<i64>> = [0, 1, 2, 3, 4, 5]
        .into_iter()
        .map(|rotation| {
            split(&items, rotation)
                .into_iter()
                .find(|&(_, cents)| cents == 34)
                .map(|(member, _)| member)
        })
        .collect();
    assert_eq!(lucky, [Some(1), Some(2), Some(3), Some(1), Some(2), Some(3)]);
}

#[test]
fn spreads_several_leftover_cents_over_different_people() {
    let result = split(&[item(200, &[1, 2, 3])], 1);
    // 66,67 each, two cents left. The turn starts with member 2.
    assert_eq!(result, shares(&[(1, 66), (2, 67), (3, 67)]));
}

#[test]
fn handles_negative_amounts_such_as_returned_deposit() {
    let result = split(&[item(100, &[1, 2, 3]), item(-25, &[1, 2])], 0);
    // Whole cents are guaranteed by the type.
    assert_eq!(sum_of(&result), 75);
}

#[test]
fn counts_a_member_listed_twice_for_a_position_only_once() {
    assert_eq!(split(&[item(100, &[1, 1, 2])], 0), shares(&[(1, 50), (2, 50)]));
}

#[test]
fn is_deterministic() {
    assert_eq!(split(&receipt_a(), 3), split(&receipt_a(), 3));
}

/// The original rejected amounts that are not whole cents (`amountCents: 1.5`
/// throws) and a negative or fractional rotation. `i64` and `u64` exclude those
/// at compile time. The only refusal left at run time in Rust is an amount too
/// large to calculate with. That must be an error and not a wrong share.
#[test]
fn rejects_amounts_it_cannot_calculate_with() {
    let huge = [item(i64::MAX, &[1]), item(i64::MAX, &[1])];
    assert_eq!(split_receipt(&huge, 0), Err(Error::Overflow));
    assert_eq!(assigned_total(&huge), Err(Error::Overflow));
    // A single amount at the end of the range is still split exactly.
    assert_eq!(
        split(&[item(i64::MAX, &[1, 2])], 0),
        shares(&[(1, i64::MAX / 2 + 1), (2, i64::MAX / 2)])
    );
    assert_eq!(
        split(&[item(i64::MIN, &[1, 2, 3])], 1)
            .values()
            .map(|&cents| i128::from(cents))
            .sum::<i128>(),
        i128::from(i64::MIN)
    );
}

#[test]
fn copes_with_large_groups_without_losing_a_cent() {
    let members: Vec<i64> = (1..=23).collect();
    let items = [
        item(99999, &members),
        item(12345, &members[..19]),
        item(777, &members[3..20]),
    ];
    assert_eq!(sum_of(&split(&items, 5)), 99999 + 12345 + 777);
}

// properties over random receipts

#[test]
fn random_the_shares_add_up_to_the_receipt_total() {
    for (index, items) in random_receipts().iter().enumerate() {
        assert_eq!(
            sum_of(&split(items, index as u64)),
            assigned_total(items).unwrap(),
            "receipt {index}"
        );
    }
}

#[test]
fn random_nobody_is_off_by_a_cent_or_more_from_their_exact_share() {
    for (index, items) in random_receipts().iter().enumerate() {
        let shares = split(items, index as u64);
        for (member, (num, den)) in exact_shares(items) {
            let cents = i128::from(shares[&member]);
            let difference = cents * den - num;
            assert!(difference.abs() < den, "receipt {index}, member {member}");
        }
    }
}

#[test]
fn random_exactly_the_members_of_assigned_positions_get_a_share() {
    for (index, items) in random_receipts().iter().enumerate() {
        let expected: BTreeSet<i64> = items.iter().flat_map(|item| item.member_ids.iter().copied()).collect();
        let actual: BTreeSet<i64> = split(items, index as u64).into_keys().collect();
        assert_eq!(actual, expected, "receipt {index}");
    }
}

#[test]
fn random_the_rotation_changes_who_gets_a_leftover_cent_never_how_many_cents_are_handed_out() {
    for items in &random_receipts()[..100] {
        let base = split(items, 0);
        for rotation in [1, 2, 3, 7] {
            let other = split(items, rotation);
            assert_eq!(sum_of(&other), sum_of(&base));
            for (member, cents) in &base {
                assert!((other[member] - cents).abs() <= 1);
            }
        }
    }
}

// assignedTotal

#[test]
fn assigned_total_counts_only_positions_that_somebody_bears() {
    assert_eq!(assigned_total(&[item(279, &[1]), item(25, &[])]), Ok(279));
}

// Not in the original: pins the port to the TypeScript it replaces.

#[test]
fn the_random_generator_is_the_one_of_the_typescript_tests() {
    let mut random = seeded(20_261_112);
    let raw: Vec<f64> = (0..3).map(|_| random.next() * 4_294_967_296.0).collect();
    assert_eq!(raw, [4_000_186_028.0, 1_496_141_301.0, 3_174_648_589.0]);
    assert_eq!(
        [
            random.int(1, 8),
            random.int(-200, 5000),
            random.int(0, 0),
            random.int(-6, 6)
        ],
        [6, 835, 0, 5]
    );
    assert_eq!(random.subset(&[1, 2, 3, 4, 5, 6, 7, 8]), [3, 6, 8]);
    assert_eq!(random.subset(&[1]), [1]);
    assert_eq!(random.subset(&[1, 2]), [1, 2]);
}

#[test]
fn random_receipts_split_exactly_as_the_typescript_original_did() {
    let mut checksum = Checksum::new();
    for (index, items) in random_receipts().iter().enumerate() {
        for (member, cents) in split(items, index as u64) {
            checksum.mix(member);
            checksum.mix(cents);
        }
    }
    // Computed by running legacy/src/core/split.ts over the same 500 receipts.
    assert_eq!(checksum.0, 3_827_959_270);
}
