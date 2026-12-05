//! Ported from `core-settle.test.ts`.

mod common;

use std::collections::BTreeMap;

use common::{Checksum, seeded};
use splitti_core::{Error, Transfer, settle};

fn balances(pairs: &[(i64, i64)]) -> BTreeMap<i64, i64> {
    pairs.iter().copied().collect()
}

fn numbered(values: &[i64]) -> BTreeMap<i64, i64> {
    values
        .iter()
        .enumerate()
        .map(|(index, &value)| (index as i64 + 1, value))
        .collect()
}

fn transfer(from: i64, to: i64, amount_cents: i64) -> Transfer {
    Transfer { from, to, amount_cents }
}

fn apply(balances: &BTreeMap<i64, i64>, transfers: &[Transfer]) -> BTreeMap<i64, i64> {
    let mut result = balances.clone();
    for &Transfer { from, to, amount_cents } in transfers {
        *result.entry(from).or_insert(0) += amount_cents;
        *result.entry(to).or_insert(0) -= amount_cents;
    }
    result
}

fn all_zero(balances: &BTreeMap<i64, i64>) -> bool {
    balances.values().all(|&cents| cents == 0)
}

/// Fewest transfers by brute force. The test divides the people into groups that
/// cancel out, in every possible way. A division into g groups needs n − g.
fn fewest_transfers(values: &[i64]) -> usize {
    fn assign(non_zero: &[i64], index: usize, group_sums: &mut Vec<i64>, most_groups: &mut usize) {
        if index == non_zero.len() {
            if group_sums.iter().all(|&sum| sum == 0) {
                *most_groups = (*most_groups).max(group_sums.len());
            }
            return;
        }
        let value = non_zero[index];
        for group in 0..group_sums.len() {
            group_sums[group] += value;
            assign(non_zero, index + 1, group_sums, most_groups);
            group_sums[group] -= value;
        }
        group_sums.push(value);
        assign(non_zero, index + 1, group_sums, most_groups);
        group_sums.pop();
    }
    let non_zero: Vec<i64> = values.iter().copied().filter(|&value| value != 0).collect();
    let mut most_groups = 0;
    assign(&non_zero, 0, &mut Vec::new(), &mut most_groups);
    non_zero.len() - most_groups
}

#[test]
fn proposes_nothing_when_everyone_is_even() {
    assert_eq!(settle(&balances(&[])), Ok(vec![]));
    assert_eq!(settle(&balances(&[(1, 0), (2, 0)])), Ok(vec![]));
}

#[test]
fn lets_the_one_who_owes_pay_the_one_who_is_owed() {
    let transfers = settle(&balances(&[(1, 815), (2, -815)])).unwrap();
    assert_eq!(transfers, [transfer(2, 1, 815)]);
}

#[test]
fn settles_the_example_from_the_wireframe_with_three_transfers() {
    // Du +12,40, Karl −8,15, Rosi −6,75, fourth person +2,50
    let balances = balances(&[(1, 1240), (2, -815), (3, -675), (4, 250)]);
    let transfers = settle(&balances).unwrap();
    assert_eq!(
        transfers,
        [transfer(2, 1, 815), transfer(3, 1, 425), transfer(3, 4, 250)]
    );
    assert!(all_zero(&apply(&balances, &transfers)));
}

#[test]
fn finds_pairs_that_cancel_out_exactly() {
    let balances = balances(&[(1, 500), (2, 300), (3, -300), (4, -500)]);
    let transfers = settle(&balances).unwrap();
    assert_eq!(transfers, [transfer(4, 1, 500), transfer(3, 2, 300)]);
}

#[test]
fn needs_fewer_transfers_than_pairing_the_largest_amounts_would() {
    // {+7, −3, −4} and {+6, −1, −5} cancel out separately: 4 transfers.
    // Always matching the largest debtor with the largest creditor needs 5.
    let balances = balances(&[(1, 700), (2, 600), (3, -500), (4, -400), (5, -300), (6, -100)]);
    let transfers = settle(&balances).unwrap();
    assert_eq!(transfers.len(), 4);
    assert!(all_zero(&apply(&balances, &transfers)));
}

#[test]
fn only_moves_money_from_people_who_owe_to_people_who_are_owed() {
    let balances = balances(&[(1, 1000), (2, -250), (3, -750)]);
    let transfers = settle(&balances).unwrap();
    for &Transfer { from, to, amount_cents } in &transfers {
        assert!(balances[&from] < 0);
        assert!(balances[&to] > 0);
        assert!(amount_cents > 0);
    }
}

#[test]
fn rejects_balances_that_do_not_add_up_to_zero() {
    assert_eq!(
        settle(&balances(&[(1, 100), (2, -99)])),
        Err(Error::Unbalanced { sum: 1 })
    );
}

#[test]
fn is_deterministic_and_independent_of_the_order_of_the_input() {
    let a = balances(&[(3, -675), (1, 1240), (4, 250), (2, -815)]);
    let b = balances(&[(1, 1240), (2, -815), (3, -675), (4, 250)]);
    assert_eq!(settle(&a), settle(&b));
}

#[test]
fn brings_everyone_to_zero_with_the_fewest_possible_transfers_random_groups() {
    let mut random = seeded(815);
    let mut checksum = Checksum::new();
    for round in 0..400 {
        let size = random.int(2, 7);
        let mut values: Vec<i64> = (0..size - 1)
            .map(|_| {
                // Small amounts, so that subsets canceling out are common.
                if random.next() < 0.2 {
                    0
                } else {
                    random.int(-6, 6) * 100
                }
            })
            .collect();
        values.push(-values.iter().sum::<i64>());
        let balances = numbered(&values);

        let transfers = settle(&balances).unwrap();
        assert!(all_zero(&apply(&balances, &transfers)), "round {round}");
        assert_eq!(transfers.len(), fewest_transfers(&values), "round {round}: {values:?}");
        for transfer in transfers {
            checksum.mix(transfer.from);
            checksum.mix(transfer.to);
            checksum.mix(transfer.amount_cents);
        }
    }

    // Not in the original: the same rounds, followed by the group of 24 from the
    // next test, run through legacy/src/core/settle.ts give this checksum.
    for transfer in settle(&large_group()).unwrap() {
        checksum.mix(transfer.from);
        checksum.mix(transfer.to);
        checksum.mix(transfer.amount_cents);
    }
    assert_eq!(checksum.0, 697_349_871);
}

fn large_group_values() -> Vec<i64> {
    let mut random = seeded(99);
    let mut values: Vec<i64> = (0..23).map(|_| random.int(-5000, 5000)).collect();
    values.push(-values.iter().sum::<i64>());
    values
}

fn large_group() -> BTreeMap<i64, i64> {
    numbered(&large_group_values())
}

#[test]
fn still_settles_a_group_that_is_too_large_for_the_exact_search() {
    let values = large_group_values();
    let balances = numbered(&values);
    let transfers = settle(&balances).unwrap();
    assert!(all_zero(&apply(&balances, &transfers)));
    let open = values.iter().filter(|&&value| value != 0).count();
    assert!(transfers.len() < open); // at most open − 1
}

#[test]
fn handles_sixteen_people_the_largest_group_searched_exactly() {
    // Eight pairs that cancel out: eight transfers.
    let mut balances = BTreeMap::new();
    for pair in 0..8 {
        balances.insert(2 * pair + 1, (pair + 1) * 137);
        balances.insert(2 * pair + 2, -(pair + 1) * 137);
    }
    let transfers = settle(&balances).unwrap();
    assert_eq!(transfers.len(), 8);
    assert!(all_zero(&apply(&balances, &transfers)));
}
