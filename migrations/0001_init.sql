-- One row per cron minute, healthy or not. Coverage and gaps are computed from here.
CREATE TABLE polls (
	polled_at INTEGER PRIMARY KEY, -- scheduled minute, unix seconds
	fetched_at INTEGER NOT NULL, -- when the fetch finished, unix seconds
	http_status INTEGER NOT NULL, -- 0 when the request never got a response
	feed_ts INTEGER, -- timestamp from the feed header
	alert_count INTEGER,
	content_hash TEXT, -- hash of the alerts, ignoring the feed timestamp
	healthy INTEGER NOT NULL, -- 1 only if the feed was fetched, decoded and fresh
	error TEXT
);

CREATE INDEX polls_by_health ON polls (healthy, polled_at);

-- One row per outage, inferred from when an alert appears in and disappears from the feed.
CREATE TABLE outages (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	alert_id TEXT NOT NULL,
	alert_hash TEXT NOT NULL, -- current version of the alert text and periods
	station TEXT, -- parsed from the alert header, NULL if the header did not match
	device_type TEXT, -- Elevator or Escalator
	device_code TEXT, -- for example 5D1L
	header TEXT NOT NULL,
	stop_ids TEXT NOT NULL, -- JSON array
	reported_start INTEGER, -- active period the TTC published, unix seconds
	reported_end INTEGER,
	observed_start INTEGER NOT NULL, -- first healthy poll that showed it active
	observed_end INTEGER, -- first healthy poll that no longer did, NULL while open
	uncertain INTEGER NOT NULL DEFAULT 0 -- 1 if polling had a gap while it was open
);

-- An alert can only have one open outage at a time.
CREATE UNIQUE INDEX one_open_outage_per_alert ON outages (alert_id) WHERE observed_end IS NULL;
CREATE INDEX outages_by_device ON outages (station, device_code, observed_start);
CREATE INDEX outages_by_start ON outages (observed_start);

-- Every distinct version of every alert, including scheduled ones that are not active yet.
CREATE TABLE alert_versions (
	alert_id TEXT NOT NULL,
	alert_hash TEXT NOT NULL,
	header TEXT NOT NULL,
	description TEXT NOT NULL,
	stop_ids TEXT NOT NULL, -- JSON array
	periods TEXT NOT NULL, -- JSON array of {start, end}
	station TEXT,
	device_type TEXT,
	device_code TEXT,
	first_seen INTEGER NOT NULL,
	PRIMARY KEY (alert_id, alert_hash)
);
