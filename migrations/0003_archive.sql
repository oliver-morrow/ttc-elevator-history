-- Index the public station archive independently of the recent-outage window.
CREATE INDEX outages_by_station_id ON outages(station, id DESC);
CREATE INDEX outages_by_alert_episode ON outages(alert_id, observed_start);
CREATE TABLE archive_stations (name TEXT PRIMARY KEY);
INSERT INTO archive_stations SELECT DISTINCT station FROM outages WHERE station IS NOT NULL;

-- Older recordings retained the first sighting of each distinct wording.
-- New change events also retain reversions to a previously seen version.
CREATE TABLE alert_changes (
  alert_id TEXT NOT NULL,
  seen_at INTEGER NOT NULL,
  alert_hash TEXT NOT NULL,
  PRIMARY KEY (alert_id, seen_at)
);
INSERT INTO alert_changes SELECT alert_id, first_seen, alert_hash FROM alert_versions;
CREATE TABLE archive_metadata (legacy_through INTEGER);
INSERT INTO archive_metadata SELECT MAX(polled_at) FROM polls;

CREATE TABLE coverage_gaps (resumed_at INTEGER PRIMARY KEY, previous_at INTEGER NOT NULL);
INSERT INTO coverage_gaps
SELECT polled_at, previous_at FROM (
  SELECT polled_at, LAG(polled_at) OVER (ORDER BY polled_at) AS previous_at
  FROM polls WHERE healthy = 1
) WHERE polled_at - previous_at > 300;
UPDATE outages SET uncertain = 1 WHERE observed_start IN (SELECT resumed_at FROM coverage_gaps);
