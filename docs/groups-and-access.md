# Groups and access

Whoever has the link of a group may do everything in it. There are no accounts or roles.

## Link and devices

- Whoever creates a group gives the group name, their own name and, if they like, further members. The device is then assigned to them.
- The link `https://<address>/g/<link code>` has 32 random letters and digits. The link code is the only key to the group and the only authorization of the API.
- On the first visit, the device picks its member from the list or creates a new one. "Who are you?" appears on every page of a group while the device has no active member there.
- The device remembers its groups and its member per group in local storage, not in the database.
- The device sends its member ID in the header `X-Splitti-Member`. The server uses it only for the change history and ignores an ID from another group.
- The installed app has "Paste invite link" on the start screen, because a link from a chat opens in the browser.
- "Share link" opens the share menu of the device. Without one, the app copies the link or shows it.
- "Remove group from this device" removes it only from the device. Nobody can delete a whole group.

## Members

- Members are names with a color, not accounts. Anyone with the link can add, rename, recolor and remove members.
- Names are unique in a group (case-insensitive) and have at most 40 characters.
- A member without any entries is deleted on removal. A member with entries is deactivated, so that old receipts and balances stay correct. Adding a deactivated name again brings the old member back. You cannot remove yourself.
- The palette has twelve colors (`web/src/app/member-colors.ts`). A new member gets the first color that nobody in the group has. Duplicate colors are allowed.
- Your own member reads "You" in balances, chips, "Paid by" and history ("You created the receipt", "paid by you"). "Who are you?" and the settings show the real names, your own with "(you)".

## Group image

- Anyone with the link can set, change and remove the image in the settings.
- The server rotates the photo upright, cuts a square from the middle, scales it to 512 pixels and stores it as JPEG. A replaced image is deleted.
- The ID of the image is part of its address, so the browser may keep every address permanently.

## History

Everyone may change everything, so the group keeps a change history, and deleted receipts can be restored. One sentence per kind of change and item ("reassigned "Salami vegan""). From four similar changes on, a number appears ("reassigned 6 items"). Saving without a change leaves no entry.
