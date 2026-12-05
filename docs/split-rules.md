# Split rules

How a receipt is split, rounded and settled. `crates/core` implements these rules as pure functions. The server checks the saving rules again.

## Split

- Each item is split evenly among the members selected for it. Shares are always equal parts.
- An item without a selection is borne by nobody. It is in the receipt total but does not count for the balances. The payer gets it back from nobody.
- The payer is preset to the member of this device and can be changed.
- Shortcuts against many taps: "all" per item, and marking several items to assign them together.
- A manual entry is a receipt with one item. Scanned and manual costs go through the same calculation.

## Items

- The description and price of each item can be overwritten. Items can be added and deleted.
- Quantity lines ("2 * 0,99") and weight lines merge with their article into one item. Quantity and weight are part of the description: "Barilla Girandole · 3 × 1,00".
- Deposit is a normal item. A discount directly below an article reduces its price. A discount on the whole purchase is spread across all items in proportion to price.
- The app does not ask for the kind of an item entered by hand. A negative amount is a discount. "Pfand" or "Leergut" in the name is a deposit. Else it is an article. The kind has no effect on the calculation.
- Amounts may be negative (deposit return, discount as its own item).

## Saving a receipt

- A receipt needs a description, a valid date and at least one item. Each item needs a description and a whole-cent amount other than zero.
- Items may stay unassigned. If items are open, the app asks "Save without assigning?" with count and sum.
- The manual entry "One amount" needs at least one person.
- Payer and all selected members must belong to the group.
- The sum of the items counts for the accounting, not the recognized receipt total. The split screen shows a difference above "Save".
- A deleted receipt no longer counts. It keeps image and items, and it can be viewed and restored. It can only be changed after restoring.

## Rounding

- Calculation is in whole cents.
- Per receipt, each person's exact share is summed across all items and only then rounded. Nobody deviates by more than one cent per receipt.
- The core rounds toward minus infinity, also for negative amounts.
- Leftover cents go to the people with the largest rounding remainder.
- On a tie, the order depends on the running number of the receipt in its group (deleted receipts count). Receipt number n prefers the member at position n of the participants sorted by ID, then the next in turn. The number never changes, so the result stays the same each time the server calculates the shares.

Worked example (receipt A, 11,63 €): Nougat Pockets 2,79 to You and Rosi. No Milk 0,95 to You. Girandole 3,00 to all four. Hauchgenuss 2,00 to You and Karl. Salami 1,00 to Karl. Käseaufschnitt 1,89 to You and Karl. Exact shares: You 5,04, Karl 3,695, Rosi 2,145, fourth person 0,75. Karl and Rosi have the same remainder, and one of them gets the leftover cent. The sum is 11,63 in both cases.

## Balances and settling up

- The balance of a person is what they paid minus their share, across all receipts and payments of the group.
- "Settle up" suggests the fewest transfers that bring all balances to zero. Up to 16 people with an open balance, the search is exact. Above that, the largest debtor pays the largest creditor, which needs at most n − 1 transfers.
- A completed transfer is recorded as a payment. "Mark as paid" records the suggestion with today's date. "Record another payment" allows any members, amounts and dates.
- A deleted payment stays visible, struck through. It cannot be restored, but it can be recorded again.
- Removed members with an open balance stay in balances and transfer suggestions until they are settled.
