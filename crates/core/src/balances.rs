//! Balances of a group.
//!
//! Balance of a person = what they paid minus their share, over all receipts
//! and payments of the group. Positive: the group owes them money.

use std::collections::BTreeMap;

use crate::split::{SplitItem, split_receipt};
use crate::{Cents, Error, MemberId};

/// A receipt as far as the balances care.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BalanceReceipt {
    /// Who paid at the till.
    pub paid_by: MemberId,
    /// The items and who shares them.
    pub items: Vec<SplitItem>,
    /// Running number of the receipt within its group, see [`split_receipt`].
    pub rotation: u64,
}

/// Money handed from one member to another.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BalancePayment {
    /// Who paid.
    pub from: MemberId,
    /// Who received.
    pub to: MemberId,
    /// How much.
    pub amount_cents: Cents,
}

/// Balance per member in cents.
///
/// Every id in `member_ids` is in the result, also with a balance of zero.
/// Members that only appear in receipts or payments are added too. The balances
/// always add up to zero.
pub fn compute_balances(
    member_ids: &[MemberId],
    receipts: &[BalanceReceipt],
    payments: &[BalancePayment],
) -> Result<BTreeMap<MemberId, Cents>, Error> {
    let mut balances: BTreeMap<MemberId, Cents> = member_ids.iter().map(|&id| (id, 0)).collect();
    let mut add = |member: MemberId, cents: i128| -> Result<(), Error> {
        let balance = balances.entry(member).or_insert(0);
        *balance = Cents::try_from(i128::from(*balance) + cents).map_err(|_| Error::Overflow)?;
        Ok(())
    };

    for receipt in receipts {
        let mut total: i128 = 0;
        for (member, cents) in split_receipt(&receipt.items, receipt.rotation)? {
            add(member, -i128::from(cents))?;
            total += i128::from(cents);
        }
        // The payer advanced exactly what the others (and they themselves) bear.
        add(receipt.paid_by, total)?;
    }

    for payment in payments {
        // Paying someone reduces the payer's debt and the receiver's credit.
        add(payment.from, i128::from(payment.amount_cents))?;
        add(payment.to, -i128::from(payment.amount_cents))?;
    }

    Ok(balances)
}
