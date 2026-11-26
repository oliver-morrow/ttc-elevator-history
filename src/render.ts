import { type OutageRecord, type PageData, loadPageData } from "./page-data.ts";
import { linesFor } from "./lines.ts";
import { renderPage } from "./page.ts";

/** Paths served from the `rendered` table. */
export const RENDERED_PATHS = [
	"/",
	"/api/status",
	"/api/outages/open",
	"/api/outages/recent",
] as const;
export type RenderedPath = (typeof RENDERED_PATHS)[number];

interface Output {
	path: RenderedPath;
	body: string;
	contentType: string;
}

const JSON_TYPE = "application/json; charset=utf-8";

/** Renders the page and every API response from one load of the data, and stores them. */
export async function renderAll(env: Env, now: number): Promise<number> {
	const d = await loadPageData(env, now);
	const outputs = buildOutputs(d);
	await env.DB.batch(
		outputs.map((o) =>
			env.DB.prepare(
				`INSERT INTO rendered (path, body, content_type, rendered_at, last_healthy_poll)
				 VALUES (?1, ?2, ?3, ?4, ?5)
				 ON CONFLICT (path) DO UPDATE SET body = excluded.body, content_type = excluded.content_type,
				   rendered_at = excluded.rendered_at, last_healthy_poll = excluded.last_healthy_poll`,
			).bind(o.path, o.body, o.contentType, now, d.lastHealthyPoll),
		),
	);
	return outputs.length;
}

function buildOutputs(d: PageData): Output[] {
	const open = d.open
		.map(publicOutage)
		.sort((a, b) => cmp(a.station, b.station) || cmp(a.device_code, b.device_code));
	const recent = [...d.open, ...d.closedThisWeek]
		.map(publicOutage)
		.sort((a, b) => b.observed_start - a.observed_start);
	const status = {
		last_poll: d.lastPoll,
		last_healthy_poll: d.lastHealthyPoll,
		polls_24h: d.readings24h + d.unhealthy24h,
		healthy_polls_24h: d.readings24h,
		open_outages: d.open.length,
	};
	return [
		{ path: "/", body: renderPage(d), contentType: "text/html; charset=utf-8" },
		{ path: "/api/status", body: JSON.stringify(status), contentType: JSON_TYPE },
		{ path: "/api/outages/open", body: JSON.stringify(open), contentType: JSON_TYPE },
		{ path: "/api/outages/recent", body: JSON.stringify(recent), contentType: JSON_TYPE },
	];
}

/** The columns the public API exposes. */
function publicOutage(o: OutageRecord) {
	return {
		id: o.id,
		record_path: `/incidents/${o.id}`,
		alert_id: o.alert_id,
		station: o.station,
		device_type: o.device_type,
		device_code: o.device_code,
		lines: linesFor(o.header, o.station),
		header: o.header,
		reported_start: o.reported_start,
		reported_end: o.reported_end,
		observed_start: o.observed_start,
		observed_end: o.observed_end,
		uncertain: o.uncertain,
	};
}

function cmp(a: string | null, b: string | null): number {
	return (a ?? "").localeCompare(b ?? "");
}
