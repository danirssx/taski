-- Delivery date of a ticket in the installation's local time: `YYYY-MM-DD` (all day) or `YYYY-MM-DDTHH:MM`.
-- It is a calendar value, not a UTC instant; the installation timezone decides "today" and "overdue".
ALTER TABLE tickets ADD COLUMN due TEXT CHECK (due IS NULL OR (
  length(due) IN (10, 16)
  AND date(substr(due, 1, 10)) IS substr(due, 1, 10)
  AND (length(due) = 10 OR (substr(due, 11, 1) = 'T' AND substr(due, 12, 2) < '24'
    AND time(substr(due, 12)) IS substr(due, 12) || ':00'))
));

-- The calendar reads dated, visible tickets by day range.
CREATE INDEX tickets_due ON tickets(due, number) WHERE due IS NOT NULL AND deleted_at IS NULL;
