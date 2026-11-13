-- The pink of the member palette became a lighter rosa. Members keep "their"
-- colour: whoever had the old value gets the new one.
UPDATE `members` SET `color` = '#ec4899' WHERE `color` = '#be185d';
