//! Splitting, rounding, balances and settling: pure functions on whole cents, no database.

pub mod balances;
pub mod error;
pub mod money;
pub mod settle;
pub mod split;

pub use balances::{BalancePayment, BalanceReceipt, compute_balances};
pub use error::Error;
pub use money::{format_cents, format_euro, parse_amount};
pub use settle::{Transfer, settle};
pub use split::{SplitItem, assigned_total, split_receipt};

/// An amount of money in whole cents.
pub type Cents = i64;

/// Database id of a group member.
pub type MemberId = i64;
