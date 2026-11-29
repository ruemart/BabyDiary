-- Solids: a list of dishes you set up, and every meal an entry of its own.
--
-- The same shape as the medicines in 013, for the same reasons. A dish (`dish`) is what
-- the household set up under Settings: its name, which meals of the day it suits, and
-- whether it is cooked at home or bought. A meal (`solids`) is what was actually spooned
-- in, pointing at its dish and carrying the name along — Pastinake comes off the list
-- after its week, and the history still has to say what she ate.
--
-- Still the one table: an entry syncs, is deleted softly, resolves conflicts and shows up
-- in the history without a line of new plumbing.

-- solids: which dish this meal was.
ALTER TABLE entries ADD COLUMN dish_id TEXT;
-- solids: which meal of the day it was — morning, midday, afternoon, evening. Stored
-- rather than derived from the time, because a lunch at a quarter past two is still the
-- lunch, and the time of day alone would call it the afternoon meal.
ALTER TABLE entries ADD COLUMN meal_slot TEXT;
-- dish: the meals it suits, comma-separated ("midday,evening"). What decides which dishes
-- the sheet offers at which time of day.
ALTER TABLE entries ADD COLUMN dish_slots TEXT;
-- dish: 'homemade' or 'bought'.
ALTER TABLE entries ADD COLUMN dish_source TEXT;
-- solids: how much, in spoons or in portions. REAL because three quarters of a portion
-- is an answer people actually give once nobody counts spoons any more.
ALTER TABLE entries ADD COLUMN solids_amount REAL;
ALTER TABLE entries ADD COLUMN solids_unit TEXT;
-- solids: how it went — 'liked', 'okay', 'refused'. Optional; null means nobody said.
ALTER TABLE entries ADD COLUMN acceptance TEXT;

-- The daily question is "has the midday meal been given", per meal of the day.
CREATE INDEX IF NOT EXISTS idx_entries_solids ON entries (child_id, meal_slot, started_at)
  WHERE type = 'solids' AND deleted = 0;
