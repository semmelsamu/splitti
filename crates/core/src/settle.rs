//! Settling up: the fewest transfers that bring every balance to zero.

use std::cmp::Reverse;
use std::collections::BTreeMap;

use crate::{Cents, Error, MemberId};

/// A proposed transfer of money.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Transfer {
    /// Who pays: a member with a negative balance.
    pub from: MemberId,
    /// Who receives: a member with a positive balance.
    pub to: MemberId,
    /// How much. Always positive.
    pub amount_cents: Cents,
}

/// Above this many people with a non-zero balance, the exact search (2^n subsets)
/// does not run. The plain pairing runs instead and needs at most n − 1 transfers.
const EXACT_LIMIT: usize = 16;

/// A member and their open balance. Inside a group that is being paired, the amount still open.
type Open = (MemberId, i128);

/// Proposes transfers from people who owe (negative balance) to people who are
/// owed (positive balance), largest amount first.
///
/// The number of transfers is minimal. The people are divided into as many groups as
/// possible whose balances cancel out. A group of k people needs k − 1
/// transfers. Finding these groups is exact for up to 16 people with open
/// balances.
///
/// Fails with [`Error::Unbalanced`] if the balances do not add up to zero.
pub fn settle(balances: &BTreeMap<MemberId, Cents>) -> Result<Vec<Transfer>, Error> {
    // Ascending member id, as the map iterates.
    let open: Vec<Open> = balances
        .iter()
        .filter(|&(_, &cents)| cents != 0)
        .map(|(&member, &cents)| (member, i128::from(cents)))
        .collect();
    let sum: i128 = open.iter().map(|&(_, cents)| cents).sum();
    if sum != 0 {
        return Err(Error::Unbalanced { sum });
    }
    if open.is_empty() {
        return Ok(Vec::new());
    }

    let groups = if open.len() <= EXACT_LIMIT {
        canceling_groups(&open)
    } else {
        vec![open]
    };
    let mut transfers = Vec::new();
    for group in &groups {
        pair_up(group, &mut transfers)?;
    }

    // Stable, readable order: largest amount first.
    transfers.sort_by_key(|transfer| (Reverse(transfer.amount_cents), transfer.from, transfer.to));
    Ok(transfers)
}

/// Splits the people into the largest possible number of groups that each add
/// up to zero. Dynamic programming over all subsets: `best[set]` is the largest
/// number of canceling groups that the set can be split into.
fn canceling_groups(open: &[Open]) -> Vec<Vec<Open>> {
    let full: usize = (1 << open.len()) - 1;
    let mut sums = vec![0i128; full + 1];
    let mut best = vec![0u8; full + 1];

    for set in 1..=full {
        let lowest = set.isolate_lowest_one();
        sums[set] = sums[set ^ lowest] + open[lowest.trailing_zeros() as usize].1;
        let mut most = 0;
        let mut rest = set;
        while rest != 0 {
            most = most.max(best[set ^ rest.isolate_lowest_one()]);
            rest &= rest - 1;
        }
        best[set] = most + u8::from(sums[set] == 0);
    }

    // Walk back from the full set. Every time the remaining set adds up to zero,
    // the people removed since the last such point form one group.
    let mut groups = Vec::new();
    let mut current = Vec::new();
    let mut set = full;
    while set != 0 {
        let target = best[set] - u8::from(sums[set] == 0);
        let mut rest = set;
        while rest != 0 {
            let bit = rest.isolate_lowest_one();
            if best[set ^ bit] == target {
                current.push(open[bit.trailing_zeros() as usize]);
                set ^= bit;
                break;
            }
            rest &= rest - 1;
        }
        if sums[set] == 0 {
            groups.push(std::mem::take(&mut current));
        }
    }
    groups
}

/// Within one group: the largest debtor pays the largest creditor until all are even.
fn pair_up(group: &[Open], transfers: &mut Vec<Transfer>) -> Result<(), Error> {
    let largest_first = |negative: bool| {
        let mut side: Vec<Open> = group
            .iter()
            .filter(|&&(_, cents)| if negative { cents < 0 } else { cents > 0 })
            .map(|&(member, cents)| (member, cents.abs()))
            .collect();
        side.sort_by_key(|&(member, cents)| (Reverse(cents), member));
        side
    };
    let mut debtors = largest_first(true);
    let mut creditors = largest_first(false);

    let (mut d, mut c) = (0, 0);
    while d < debtors.len() && c < creditors.len() {
        let amount = debtors[d].1.min(creditors[c].1);
        transfers.push(Transfer {
            from: debtors[d].0,
            to: creditors[c].0,
            amount_cents: Cents::try_from(amount).map_err(|_| Error::Overflow)?,
        });
        debtors[d].1 -= amount;
        creditors[c].1 -= amount;
        if debtors[d].1 == 0 {
            d += 1;
        }
        if creditors[c].1 == 0 {
            c += 1;
        }
    }
    Ok(())
}
