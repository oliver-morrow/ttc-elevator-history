import {
	type Alert,
	type Feed,
	type FetchResult,
	decodeFeed,
	fetchFeedBytes,
	isActive,
} from "./feed.ts";
import { alertHash, feedContentHash } from "./hash.ts";

/** A feed older than this is stale: the poll is recorded as unhealthy and nothing else changes. */
export const STALE_AFTER_S = 180;

/** If the last healthy poll is older than this, outages that were open across the gap are marked uncertain. */
export const GAP_S = 300;

/** Injected so tests can control the feed and the clock. */
export interface CollectorDeps {
	fetchBytes: () => Promise<FetchResult>;
	now: () => number; // milliseconds
}

const defaultDeps: CollectorDeps = { fetchBytes: fetchFeedBytes, now: () => Date.now() };

export type PollOutcome =
	| {
			polledAt: number;
			healthy: true;
			alerts: number;
			opened: number;
			closed: number;
			edited: number;
			afterGap: boolean;
			snapshotSaved: boolean;
	  }
	| { polledAt: number; healthy: false; error: string }
	| { polledAt: number; duplicate: true };

interface OpenOutage {
	id: number;
	alert_id: string;
	alert_hash: string;
}

export async function collect(
	env: Env,
	scheduledTimeMs: number,
	deps: CollectorDeps = defaultDeps,
): Promise<PollOutcome> {
	// One row per cron minute. Keying on the scheduled minute (not the clock) means a
	// duplicate invocation for the same minute fails its insert and changes nothing.
	const polledAt = Math.floor(scheduledTimeMs / 60_000) * 60;

	let fetched: FetchResult;
	try {
		fetched = await deps.fetchBytes();
	} catch (error) {
		fetched = { ok: false, status: 0, error: `fetch failed: ${describe(error)}` };
	}
	const fetchedAt = Math.floor(deps.now() / 1000);
	if (!fetched.ok) {
		return recordUnhealthy(env, {
			polledAt,
			fetchedAt,
			status: fetched.status,
			error: fetched.error,
		});
	}

	let feed: Feed;
	try {
		feed = decodeFeed(fetched.bytes);
	} catch (error) {
		// Keep the bytes so a format change can be investigated later.
		await env.SNAPSHOTS.put(`failed/${polledAt}.pb`, fetched.bytes);
		return recordUnhealthy(env, {
			polledAt,
			fetchedAt,
			status: fetched.status,
			error: `decode failed: ${describe(error)}`,
		});
	}

	const feedAge = fetchedAt - feed.timestamp;
	if (feedAge > STALE_AFTER_S) {
		return recordUnhealthy(env, {
			polledAt,
			fetchedAt,
			status: fetched.status,
			feedTs: feed.timestamp,
			alertCount: feed.alerts.length,
			error: `stale feed: ${feedAge}s old`,
		});
	}

	const hashes = new Map<string, string>();
	for (const alert of feed.alerts) hashes.set(alert.id, await alertHash(alert));
	const contentHash = await feedContentHash(hashes);

	const lastHealthy = await env.DB.prepare(
		`SELECT polled_at, content_hash FROM polls WHERE healthy = 1 AND polled_at < ?1 ORDER BY polled_at DESC LIMIT 1`,
	)
		.bind(polledAt)
		.first<{ polled_at: number; content_hash: string }>();
	const { results: open } = await env.DB.prepare(
		`SELECT id, alert_id, alert_hash FROM outages WHERE observed_end IS NULL`,
	).all<OpenOutage>();

	const statements: D1PreparedStatement[] = [
		env.DB.prepare(
			`INSERT INTO polls (polled_at, fetched_at, http_status, feed_ts, alert_count, content_hash, healthy)
			 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1)`,
		).bind(polledAt, fetchedAt, fetched.status, feed.timestamp, feed.alerts.length, contentHash),
		countReading(env.DB, polledAt, "healthy"),
	];

	// After a gap we can't say exactly when an outage that was open during it ended,
	// or whether it ended and restarted, so those outages are flagged.
	const afterGap = lastHealthy !== null && polledAt - lastHealthy.polled_at > GAP_S;
	if (afterGap && open.length > 0) {
		statements.push(env.DB.prepare(`UPDATE outages SET uncertain = 1 WHERE observed_end IS NULL`));
	}

	// Scheduled alerts are in the feed before they start; they only count once active.
	const active = feed.alerts.filter((alert) => isActive(alert, feed.timestamp));
	const activeIds = new Set(active.map((alert) => alert.id));
	const openByAlert = new Map(open.map((outage) => [outage.alert_id, outage]));
	let opened = 0;
	let closed = 0;
	let edited = 0;

	for (const alert of active) {
		const hash = hashes.get(alert.id)!;
		const existing = openByAlert.get(alert.id);
		if (!existing) {
			statements.push(openOutage(env.DB, alert, hash, polledAt));
			opened++;
		} else if (existing.alert_hash !== hash) {
			statements.push(updateOutage(env.DB, existing.id, alert, hash));
			edited++;
		}
	}
	// Only a healthy poll gets this far, so a missing alert really is gone from the feed.
	for (const outage of open) {
		if (!activeIds.has(outage.alert_id)) {
			statements.push(
				env.DB.prepare(`UPDATE outages SET observed_end = ?1 WHERE id = ?2`).bind(
					polledAt,
					outage.id,
				),
			);
			closed++;
		}
	}

	const contentChanged = contentHash !== lastHealthy?.content_hash;
	if (contentChanged) {
		for (const alert of feed.alerts) {
			statements.push(recordVersion(env.DB, alert, hashes.get(alert.id)!, polledAt));
		}
		// Content-addressed: one object per distinct set of alerts. The polls table records
		// which set was live at each minute, so the history can be rebuilt from R2 alone.
		await env.SNAPSHOTS.put(`snapshots/${contentHash}.pb`, fetched.bytes, {
			customMetadata: { feedTs: String(feed.timestamp), firstPolledAt: String(polledAt) },
		});
	}

	try {
		// A D1 batch is one transaction: the whole poll is recorded, or none of it is.
		await env.DB.batch(statements);
	} catch (error) {
		if (isDuplicatePoll(error)) return { polledAt, duplicate: true };
		throw error;
	}

	return {
		polledAt,
		healthy: true,
		alerts: feed.alerts.length,
		opened,
		closed,
		edited,
		afterGap,
		snapshotSaved: contentChanged,
	};
}

function openOutage(
	db: D1Database,
	alert: Alert,
	hash: string,
	polledAt: number,
): D1PreparedStatement {
	const period = alert.periods[0];
	return db
		.prepare(
			`INSERT INTO outages (alert_id, alert_hash, station, device_type, device_code, header, stop_ids,
			                      reported_start, reported_end, observed_start)
			 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
		)
		.bind(
			alert.id,
			hash,
			alert.station,
			alert.deviceType,
			alert.deviceCode,
			alert.header,
			JSON.stringify(alert.stopIds),
			period?.start ?? null,
			period?.end ?? null,
			polledAt,
		);
}

function updateOutage(
	db: D1Database,
	outageId: number,
	alert: Alert,
	hash: string,
): D1PreparedStatement {
	const period = alert.periods[0];
	return db
		.prepare(
			`UPDATE outages SET alert_hash = ?1, station = ?2, device_type = ?3, device_code = ?4, header = ?5,
			                    stop_ids = ?6, reported_start = ?7, reported_end = ?8
			 WHERE id = ?9`,
		)
		.bind(
			hash,
			alert.station,
			alert.deviceType,
			alert.deviceCode,
			alert.header,
			JSON.stringify(alert.stopIds),
			period?.start ?? null,
			period?.end ?? null,
			outageId,
		);
}

function recordVersion(
	db: D1Database,
	alert: Alert,
	hash: string,
	polledAt: number,
): D1PreparedStatement {
	return db
		.prepare(
			`INSERT OR IGNORE INTO alert_versions (alert_id, alert_hash, header, description, stop_ids, periods,
			                                       station, device_type, device_code, first_seen)
			 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
		)
		.bind(
			alert.id,
			hash,
			alert.header,
			alert.description,
			JSON.stringify(alert.stopIds),
			JSON.stringify(alert.periods),
			alert.station,
			alert.deviceType,
			alert.deviceCode,
			polledAt,
		);
}

async function recordUnhealthy(
	env: Env,
	poll: {
		polledAt: number;
		fetchedAt: number;
		status: number;
		error: string;
		feedTs?: number;
		alertCount?: number;
	},
): Promise<PollOutcome> {
	const result = await env.DB.prepare(
		`INSERT OR IGNORE INTO polls (polled_at, fetched_at, http_status, feed_ts, alert_count, healthy, error)
		 VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6)`,
	)
		.bind(
			poll.polledAt,
			poll.fetchedAt,
			poll.status,
			poll.feedTs ?? null,
			poll.alertCount ?? null,
			poll.error,
		)
		.run();
	if (result.meta.changes === 0) return { polledAt: poll.polledAt, duplicate: true };
	await countReading(env.DB, poll.polledAt, "unhealthy").run();
	return { polledAt: poll.polledAt, healthy: false, error: poll.error };
}

/** Adds one reading to its hour's tally in poll_hours. */
function countReading(
	db: D1Database,
	polledAt: number,
	kind: "healthy" | "unhealthy",
): D1PreparedStatement {
	const hour = Math.floor(polledAt / 3600) * 3600;
	return db
		.prepare(
			`INSERT INTO poll_hours (hour, ${kind}) VALUES (?1, 1)
			 ON CONFLICT (hour) DO UPDATE SET ${kind} = ${kind} + 1`,
		)
		.bind(hour);
}

function isDuplicatePoll(error: unknown): boolean {
	const text = describe(error);
	return text.includes("UNIQUE") && text.includes("polls.polled_at");
}

function describe(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
