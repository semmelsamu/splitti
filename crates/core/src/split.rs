//! Splitting a receipt among people.
//!
//! Rules (docs/PLAN.md, "Aufteilungsregeln"):
//!   - Every position is shared equally by the members selected for it;
//!     a position without members is borne by nobody.
//!   - Per receipt, each person's exact share is summed over all positions and
//!     rounded only then, so nobody is off by more than one cent per receipt.
//!   - Leftover cents go to the people with the largest rounding remainder.
//!     On a tie the order rotates from receipt to receipt.

use std::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet};

use crate::{Cents, Error, MemberId};

/// One position of a receipt.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SplitItem {
    /// Price of the position; negative for a returned deposit or a discount.
    pub amount_cents: Cents,
    /// Members who share this position; empty = nobody. Duplicates count once.
    pub member_ids: Vec<MemberId>,
}

impl SplitItem {
    /// A position of `amount_cents` shared by `member_ids`.
    pub fn new(amount_cents: Cents, member_ids: impl Into<Vec<MemberId>>) -> Self {
        Self {
            amount_cents,
            member_ids: member_ids.into(),
        }
    }
}

/// Share of each member in cents.
///
/// The shares add up to exactly the sum of the positions that have members.
/// Members that take part in no position are not in the result.
///
/// `rotation` decides ties between equal remainders: the running number of the
/// receipt within its group. Receipt n prefers the tied member at index n
/// (modulo the number of participants, in ascending member id order).
///
/// Fails with [`Error::Overflow`] only for amounts or group sizes far beyond
/// anything a receipt can hold.
pub fn split_receipt(items: &[SplitItem], rotation: u64) -> Result<BTreeMap<MemberId, Cents>, Error> {
    // Exact shares as fractions over one common denominator: the least common
    // multiple of all group sizes. 128 bits, so real groups cannot overflow.
    let mut denominator: i128 = 1;
    let mut assigned: Vec<(i128, BTreeSet<MemberId>)> = Vec::new();
    for item in items {
        let members: BTreeSet<MemberId> = item.member_ids.iter().copied().collect();
        if members.is_empty() {
            continue;
        }
        denominator = lcm(denominator, members.len() as i128)?;
        assigned.push((i128::from(item.amount_cents), members));
    }

    let mut numerators: BTreeMap<MemberId, i128> = BTreeMap::new();
    let mut total: i128 = 0;
    for (amount, members) in &assigned {
        total = total.checked_add(*amount).ok_or(Error::Overflow)?;
        let part = amount
            .checked_mul(denominator / members.len() as i128)
            .ok_or(Error::Overflow)?;
        for &member in members {
            let numerator = numerators.entry(member).or_insert(0);
            *numerator = numerator.checked_add(part).ok_or(Error::Overflow)?;
        }
    }

    let count = numerators.len();
    if count == 0 {
        return Ok(BTreeMap::new());
    }
    let shift = (rotation % count as u64) as usize;

    // Round down, remember the remainder. Participants are in ascending id order.
    struct Part {
        member: MemberId,
        cents: i128,
        remainder: i128,
        /// Position in the tie order of this receipt.
        turn: usize,
    }
    let mut parts: Vec<Part> = numerators
        .iter()
        .enumerate()
        .map(|(index, (&member, &numerator))| Part {
            member,
            cents: numerator.div_euclid(denominator),
            remainder: numerator.rem_euclid(denominator),
            turn: (index + count - shift) % count,
        })
        .collect();

    // What rounding down left over: fewer cents than there are participants.
    let leftover = total - parts.iter().map(|part| part.cents).sum::<i128>();
    let leftover = usize::try_from(leftover).map_err(|_| Error::Overflow)?;
    let mut by_remainder: Vec<usize> = (0..count).collect();
    by_remainder.sort_by_key(|&index| (Reverse(parts[index].remainder), parts[index].turn));
    for &index in by_remainder.iter().take(leftover) {
        parts[index].cents += 1;
    }

    parts
        .into_iter()
        .map(|part| Ok((part.member, Cents::try_from(part.cents).map_err(|_| Error::Overflow)?)))
        .collect()
}

/// Sum of the positions that somebody bears: the amount that counts for the settlement.
pub fn assigned_total(items: &[SplitItem]) -> Result<Cents, Error> {
    items
        .iter()
        .filter(|item| !item.member_ids.is_empty())
        .try_fold(0, |sum: Cents, item| sum.checked_add(item.amount_cents))
        .ok_or(Error::Overflow)
}

fn gcd(mut a: i128, mut b: i128) -> i128 {
    while b != 0 {
        (a, b) = (b, a % b);
    }
    a
}

fn lcm(a: i128, b: i128) -> Result<i128, Error> {
    (a / gcd(a, b)).checked_mul(b).ok_or(Error::Overflow)
}
