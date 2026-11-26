-- Older closed episodes retain an unspecified end reason.
ALTER TABLE outages ADD COLUMN end_reason TEXT;
