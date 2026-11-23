/**
 * Everything the record page and the JSON API show. The render cron loads this once a
 * minute, so every query here is shaped to read few rows.
 */

export interface OutageRecord {
	id: number;
	alert_id: string;
	alert_hash: string;
	station: string | null;
	device_type: string | null;
	device_code: string | null;
	header: string;
	reported_start: number | null;
	reported_end: number | null;
	observed_start: number;
	observed_end: number | null;
	uncertain: number;
}

export interface EarlierWording {
	alert_id: string;
	header: string;
	first_seen: number;
}

export interface PageData {
	now: number;
	firstPoll: number | null;
	lastPoll: number | null;
	lastHealthyPoll: number | null;
	/** Readings in the 24 hourly buckets up to now. */
	readings24h: number;
	unhealthy24h: number;
	expected24h: number;
	lastError: { polled_at: number; error: string } | null;
	open: OutageRecord[];
	closedThisWeek: OutageRecord[];
	/** Outages recorded since the collector started. */
	totalRecorded: number;
	/** Earlier wordings of open outages' alerts, keyed by alert id, oldest first. */
	earlierWording: Map<string, EarlierWording[]>;
}

interface Stats {
	first_poll: number | null;
	last_poll: number | null;
	last_healthy_poll: number | null;
	readings: number | null;
	unhealthy: number | null;
	total_recorded: number | null;
}

const OUTAGE_COLUMNS = `id, alert_id, alert_hash, station, device_type, device_code, header, reported_start,
	reported_end, observed_start, observed_end, uncertain`;

export async function loadPageData(env: Env, now: number): Promise<PageData> {
	const windowStart = Math.floor(now / 3600) * 3600 - 23 * 3600;
	const weekAgo = now - 7 * 86_400;
	const db = env.DB;

	const [stats, open, versions, closed, lastError] = await Promise.all([
		db
			.prepare(
				`SELECT
				   (SELECT MIN(polled_at) FROM polls) AS first_poll,
				   (SELECT MAX(polled_at) FROM polls) AS last_poll,
				   (SELECT MAX(polled_at) FROM polls WHERE healthy = 1) AS last_healthy_poll,
				   (SELECT SUM(healthy) FROM poll_hours WHERE hour >= ?1) AS readings,
				   (SELECT SUM(unhealthy) FROM poll_hours WHERE hour >= ?1) AS unhealthy,
				   (SELECT MAX(id) FROM outages) AS total_recorded`,
			)
			.bind(windowStart)
			.first<Stats>(),
		db
			.prepare(`SELECT ${OUTAGE_COLUMNS} FROM outages WHERE observed_end IS NULL`)
			.all<OutageRecord>(),
		db
			.prepare(
				`SELECT v.alert_id, v.header, v.first_seen FROM alert_versions v
				 JOIN outages o ON o.alert_id = v.alert_id AND o.observed_end IS NULL
				 WHERE v.alert_hash <> o.alert_hash ORDER BY v.first_seen`,
			)
			.all<EarlierWording>(),
		db
			.prepare(
				`SELECT ${OUTAGE_COLUMNS} FROM outages WHERE observed_end >= ?1 ORDER BY observed_end DESC LIMIT 500`,
			)
			.bind(weekAgo)
			.all<OutageRecord>(),
		db
			.prepare(
				`SELECT polled_at, error FROM polls WHERE healthy = 0 AND polled_at >= ?1 ORDER BY polled_at DESC LIMIT 1`,
			)
			.bind(windowStart)
			.first<{ polled_at: number; error: string }>(),
	]);

	const earlierWording = new Map<string, EarlierWording[]>();
	for (const version of versions.results) {
		const list = earlierWording.get(version.alert_id) ?? [];
		list.push(version);
		earlierWording.set(version.alert_id, list);
	}

	const firstPoll = stats?.first_poll ?? null;
	// Readings the collector should have made in the window, counting from its first.
	const countFrom = firstPoll === null ? now : Math.max(firstPoll, windowStart);
	const expected24h = firstPoll === null ? 0 : Math.floor((now - countFrom) / 60) + 1;

	return {
		now,
		firstPoll,
		lastPoll: stats?.last_poll ?? null,
		lastHealthyPoll: stats?.last_healthy_poll ?? null,
		readings24h: stats?.readings ?? 0,
		unhealthy24h: stats?.unhealthy ?? 0,
		expected24h,
		lastError: lastError ?? null,
		open: open.results,
		closedThisWeek: closed.results,
		totalRecorded: stats?.total_recorded ?? 0,
		earlierWording,
	};
}
