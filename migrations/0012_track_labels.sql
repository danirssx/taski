-- Tracks created in Taski: a plan row whose area_id is not in the installation configuration carries its own label.
-- For a configured area, a non-null label overrides the configured one (rename without editing the configuration).
-- Version, insert, update and no-delete guards from 0009 still apply to every row.
ALTER TABLE area_plans ADD COLUMN label TEXT CHECK (label IS NULL OR (length(trim(label)) BETWEEN 1 AND 64 AND label = trim(label)));
