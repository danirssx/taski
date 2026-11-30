-- Tracks can be archived (hidden, tickets kept in place, restorable) or deleted (tickets moved to another track).
ALTER TABLE area_plans ADD COLUMN state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','archived','deleted'));
