-- Pre-rendered responses. A render cron writes them once a minute, and every public
-- request reads one row, so page traffic can't exhaust the free daily D1 read limit
-- that the collector also depends on.
CREATE TABLE rendered (
	path TEXT PRIMARY KEY, -- for example / or /api/status
	body TEXT NOT NULL,
	content_type TEXT NOT NULL,
	rendered_at INTEGER NOT NULL, -- unix seconds
	last_healthy_poll INTEGER -- newest healthy reading the body reflects
);

-- Readings per hour, kept by the collector, so 24-hour coverage costs 24 row reads
-- instead of counting 1,440 polls.
CREATE TABLE poll_hours (
	hour INTEGER PRIMARY KEY, -- unix seconds at the start of the hour
	healthy INTEGER NOT NULL DEFAULT 0,
	unhealthy INTEGER NOT NULL DEFAULT 0
);

INSERT INTO poll_hours (hour, healthy, unhealthy)
SELECT polled_at / 3600 * 3600, SUM(healthy), SUM(1 - healthy) FROM polls GROUP BY polled_at / 3600;

-- Lets "ended in the last 7 days" read only recent outages.
CREATE INDEX outages_by_end ON outages (observed_end);
