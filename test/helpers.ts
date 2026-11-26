import { env } from "cloudflare:test";
import GtfsRealtimeBindings from "gtfs-realtime-bindings";
import protobuf from "protobufjs/minimal";
import endReason from "../migrations/0004_end_reason.sql?raw";
import archive from "../migrations/0003_archive.sql?raw";
import init from "../migrations/0001_init.sql?raw";
import prerender from "../migrations/0002_prerender.sql?raw";
import { type CollectorDeps, type PollOutcome, collect } from "../src/collect.ts";

// The test runtime exposes a Node Buffer shim whose utf8Write rejects protobufjs's
// arguments. Encoding fake feeds with the plain-JS writer avoids it.
Reflect.set(protobuf.util, "Buffer", null);
protobuf.configure();

const { FeedMessage } = GtfsRealtimeBindings.transit_realtime;

export interface TestAlert {
	id: string;
	header: string;
	start?: number;
	end?: number;
	stopId?: string;
}

/** Builds a binary GTFS-RT feed like the TTC's, for tests. */
export function encodeFeed(timestamp: number, alerts: TestAlert[]): Uint8Array {
	return FeedMessage.encode({
		header: { gtfsRealtimeVersion: "2.0", timestamp },
		entity: alerts.map((alert) => ({
			id: alert.id,
			alert: {
				activePeriod: alert.start || alert.end ? [{ start: alert.start, end: alert.end }] : [],
				informedEntity: [{ stopId: alert.stopId ?? "13751" }],
				headerText: { translation: [{ text: alert.header, language: "en" }] },
			},
		})),
	}).finish();
}

/** A fixed minute boundary to count test polls from. */
export const BASE = 1_795_000_020;

export function minute(n: number): number {
	return BASE + n * 60;
}

export type FeedSource = { alerts: TestAlert[]; feedAgeS?: number } | { fail: string };

/** Runs one collector poll for test minute `n` against a fake feed. */
export function pollAt(n: number, source: FeedSource): Promise<PollOutcome> {
	const polledAt = minute(n);
	const fetchedAt = polledAt + 2;
	const deps: CollectorDeps = {
		now: () => fetchedAt * 1000,
		fetchBytes: async () =>
			"fail" in source
				? { ok: false, status: 503, error: source.fail }
				: {
						ok: true,
						status: 200,
						bytes: encodeFeed(fetchedAt - (source.feedAgeS ?? 1), source.alerts),
					},
	};
	return collect(env, polledAt * 1000, deps);
}

/** Drops and recreates every table, and empties the snapshot bucket. */
export async function resetStorage(): Promise<void> {
	const drops = [
		...["archive_metadata", "coverage_gaps", "alert_changes", "archive_stations"].map(
			(t) => "DROP TABLE IF EXISTS " + t,
		),
		"DROP TABLE IF EXISTS polls",
		"DROP TABLE IF EXISTS outages",
		"DROP TABLE IF EXISTS alert_versions",
		"DROP TABLE IF EXISTS rendered",
		"DROP TABLE IF EXISTS poll_hours",
	];
	const creates = [init, prerender, archive, endReason]
		.join(";\n")
		.split(";")
		.map((statement) => statement.trim())
		.filter((statement) => statement.length > 0);
	await env.DB.batch([...drops, ...creates].map((sql) => env.DB.prepare(sql)));

	const listed = await env.SNAPSHOTS.list();
	if (listed.objects.length > 0)
		await env.SNAPSHOTS.delete(listed.objects.map((object) => object.key));
}

export const ELEVATOR = {
	id: "80886",
	header:
		"Castle Frank: Elevator 5D1L out of service between Castle Frank Rd entrance and Line 2 platform.",
};
export const ESCALATOR = {
	id: "80901",
	header:
		"St Andrew: Escalator 6Y1E out of service from Line 1 platform to concourse while we perform maintenance.",
};
