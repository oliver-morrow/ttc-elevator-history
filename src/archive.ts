import table from "../data/station-lines.json";
import {
	dayStart,
	describeAlert,
	escapeHtml as esc,
	formatDate,
	formatDateTime as time,
	formatDuration,
	localDay,
	shiftDay,
} from "./describe.ts";
import type { ActivePeriod } from "./feed.ts";
import { type DeviceSummary, summarizeDevices } from "./durations.ts";
import { renderElevatorHistory } from "./history.ts";
import { lineBullets } from "./lines.ts";
import {
	incidentTitle,
	documentPage,
	FEED,
	incidentPath,
	incidentRow,
	type RowContext,
	LICENCE,
	LICENCE_URL,
	stationPath,
} from "./layout.ts";
import type { OutageRecord } from "./page-data.ts";

const WEEK = 7 * 86400;
const PAGE_SIZE = 40;
interface Coverage {
	first: number | null;
	last: number | null;
}
function coverage(db: D1Database) {
	return db
		.prepare(
			"SELECT (SELECT MIN(polled_at) FROM polls WHERE healthy=1) AS first, (SELECT MAX(polled_at) FROM polls WHERE healthy=1) AS last",
		)
		.first<Coverage>();
}
function coverageNote(c: Coverage | null) {
	if (c?.first == null || c.last == null) return "<p>No readings yet.</p>";
	const stale = Date.now() / 1000 - c.last > 300;
	return `<p class="${stale ? "stale" : "meta"}">Recording since ${localDay(c.first)} · ${stale ? "Updates delayed. Last reading" : "Last reading"} ${time(c.last)}</p>`;
}
function html(title: string, subtitle: string, body: string, status = 200, description?: string) {
	return new Response(documentPage(title, subtitle, body, false, description), {
		status,
		headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=30" },
	});
}
function bad(message: string) {
	return html("Invalid archive request", "Station archive", esc(message), 400);
}
function missing() {
	return html(
		"Record unavailable",
		"Station archive",
		"<p>No archive record matches this address.</p>",
		404,
	);
}
export async function archiveRoute(url: URL, db: D1Database): Promise<Response> {
	if (url.pathname === "/weekly") return weekly(url, db);
	if (url.pathname === "/station") {
		const name = url.searchParams.get("name");
		if (!name || name.length > 250) return bad("Choose a station from the archive.");
		return new Response(null, { status: 303, headers: { location: stationPath(name) } });
	}
	const incident = /^\/incidents\/([1-9]\d{0,14})$/.exec(url.pathname);
	if (incident) return incidentPage(db, Number(incident[1]));
	const station = /^\/stations\/([^/]+)(\/export\.csv)?$/.exec(url.pathname);
	if (!station) return missing();
	let name: string;
	try {
		name = decodeURIComponent(station[1]);
	} catch {
		return bad("Invalid station name.");
	}
	if (
		name.length > 250 ||
		(!Object.hasOwn(table.stations, name) &&
			!(await db.prepare("SELECT 1 FROM archive_stations WHERE name=?").bind(name).first()))
	)
		return missing();
	return stationPage(url, db, name, Boolean(station[2]));
}

interface Revision {
	seen_at: number;
	header: string;
	description: string;
	periods: string;
}
async function incidentPage(db: D1Database, id: number) {
	const o = await db
		.prepare("SELECT * FROM outages WHERE id=?")
		.bind(id)
		.first<OutageRecord & { end_reason: string | null }>();
	if (!o) return missing();
	// Include advance notices for this episode, but exclude changes belonging to earlier episodes.
	const previous = await db
		.prepare("SELECT MAX(observed_end) AS ended FROM outages WHERE alert_id=? AND id<?")
		.bind(o.alert_id, id)
		.first<{ ended: number | null }>();
	const lower = previous?.ended ?? 0;
	const [versions, baseline, c, metadata] = await Promise.all([
		db
			.prepare(`SELECT seen_at, header, description, periods FROM alert_changes c JOIN alert_versions v USING(alert_id,alert_hash)
		WHERE c.alert_id=? AND seen_at>=? AND seen_at<? ORDER BY seen_at`)
			.bind(
				o.alert_id,
				lower,
				o.observed_end === null
					? Number.MAX_SAFE_INTEGER
					: o.observed_end + Number(o.end_reason === "inactive"),
			)
			.all<Revision>(),
		db
			.prepare(`SELECT seen_at, header, description, periods FROM alert_changes c JOIN alert_versions v USING(alert_id,alert_hash)
		WHERE c.alert_id=? AND seen_at<? ORDER BY seen_at DESC LIMIT 1`)
			.bind(o.alert_id, lower)
			.first<Revision>(),
		coverage(db),
		db
			.prepare("SELECT legacy_through FROM archive_metadata")
			.first<{ legacy_through: number | null }>(),
	]);
	const revisions = versions.results;
	// A reissued alert may carry earlier wording forward. Do not date that wording to this episode.
	const changes = revisions
		.map((v) => {
			const periods: ActivePeriod[] = JSON.parse(v.periods);
			const ends =
				periods.map((p) => (p.end === null ? "Open-ended" : time(p.end))).join(" · ") ||
				"Open-ended";
			return `<li><strong>${time(v.seen_at)}</strong><br>TTC alert end: ${ends}<br>${esc(v.header)}${v.description ? `<p>${esc(v.description)}</p>` : ""}</li>`;
		})
		.join("");
	const earlier =
		baseline && !revisions.some((v) => v.seen_at <= o.observed_start)
			? `<p>Wording carried over from an earlier notice: ${esc(baseline.header)}</p>`
			: "";
	const legacy =
		metadata?.legacy_through != null && o.observed_start <= metadata.legacy_through
			? "<p>The early archive saved repeated wording only once.</p>"
			: "";
	const gaps = await db
		.prepare(
			"SELECT previous_at,resumed_at FROM coverage_gaps WHERE resumed_at>=? AND resumed_at<=? ORDER BY resumed_at",
		)
		.bind(o.observed_start, o.observed_end ?? c?.last ?? o.observed_start)
		.all<{ previous_at: number; resumed_at: number }>();
	const gapList = gaps.results
		.map((g) => `<li>${time(g.previous_at)} to ${time(g.resumed_at)}</li>`)
		.join("");
	const link = o.station
		? `<p><a href="${esc(stationPath(o.station))}">All ${esc(o.station)} records</a></p>`
		: "";
	const status =
		o.observed_end !== null
			? "Alert ended " + time(o.observed_end)
			: c?.last != null
				? "Alert active at last reading · " + time(c.last)
				: "Last reading unavailable";
	const delayed = o.observed_end === null && c?.last != null && Date.now() / 1000 - c.last > 300;
	return html(
		incidentTitle(o),
		`Record ${o.id} · TTC alert ${o.alert_id}`,
		`<p class="${delayed ? "stale" : "meta"}"><strong>${status}</strong>${delayed ? " (updates delayed)" : ""}</p>${link}
	<h2>Affected path</h2><p>${esc(describeAlert(o.header, o.station).where)}</p>${alternative(o)}
	<h2>Alert dates</h2><dl><dt>First seen by archive</dt><dd>${time(o.observed_start)}</dd>
	${o.end_reason ? `<dt>How the alert ended</dt><dd>${o.end_reason === "absent" ? "Removed from the feed" : "Active period expired or changed"}</dd>` : ""}
	<dt>TTC start date</dt><dd>${o.reported_start === null ? "None listed" : time(o.reported_start)}</dd><dt>TTC end date</dt><dd>${o.reported_end === null ? "None listed" : time(o.reported_end)}</dd></dl>
	${gapList ? `<h2>Observation gaps</h2><ul>${gapList}</ul>` : o.uncertain ? "<p>Gap in observations.</p>" : ""}
	<h2>TTC notice</h2><blockquote>${esc(o.header)}</blockquote>
	${changes || earlier || legacy ? `<details><summary>Notice history</summary>${earlier}${changes ? `<ol class="entries">${changes}</ol>` : ""}${legacy}</details>` : ""}`,
	);
}
function alternative(o: OutageRecord) {
	if (
		o.station !== "Castle Frank" ||
		o.device_type !== "Elevator" ||
		!/out of service/i.test(o.header)
	)
		return "";
	const east = o.device_code === "5D2L" && /eastbound/i.test(o.header);
	const west = o.device_code === "5D1L" && /westbound/i.test(o.header);
	if (!east && !west) return "";
	return `<h2>TTC accessible alternative</h2><p class="meta">Station directions checked 23 Nov 2026.</p><p><b>Entering the station.</b> ${east ? "Travel west to Sherbourne and use the elevators to change to an eastbound train." : "Travel east to Broadview and use the elevators to change to a westbound train."}</p>
	<p><b>Exiting the station.</b> ${east ? "Continue east to Broadview, change to a westbound train and return to Castle Frank." : "Continue west to Sherbourne, change to an eastbound train and return to Castle Frank."}</p>
	<p><a href="https://www.ttc.ca/subway-stations/castle-frank-station">TTC station directions</a> · <a href="https://www.ttc.ca/service-alerts">Check elevator alerts before travelling</a>.</p>`;
}

async function stationPage(url: URL, db: D1Database, name: string, csv: boolean) {
	const from = url.searchParams.get("from") || "";
	const to = url.searchParams.get("to") || "";
	const start = from ? dayStart(from) : 0;
	if (start === null || (to && dayStart(to) === null))
		return bad("Enter valid Toronto calendar dates.");
	const end = to ? dayStart(shiftDay(to, 1)) : Number.MAX_SAFE_INTEGER;
	if (end === null || end <= start) return bad("The end date must be on or after the start date.");
	const before = url.searchParams.get("before") ?? String(Number.MAX_SAFE_INTEGER);
	if (!/^\d{1,16}$/.test(before) || !Number.isSafeInteger(Number(before)))
		return bad("Invalid record cursor.");
	const base = stationPath(name);
	const filter = new URLSearchParams();
	if (from) filter.set("from", from);
	if (to) filter.set("to", to);
	const c = await coverage(db);
	const sql = `SELECT * FROM outages WHERE station=? AND id<? AND observed_start<? AND
		(observed_end>? OR (observed_end IS NULL AND ?>=?)) ORDER BY id DESC LIMIT ?`;
	const query = (cursor: number, limit: number) =>
		db
			.prepare(sql)
			.bind(name, cursor, end, start, c?.last ?? 0, start, limit)
			.all<OutageRecord>();
	if (csv) return exportCsv(query, url.origin);
	const [records, gaps] = await Promise.all([
		query(Number(before), PAGE_SIZE + 1),
		db
			.prepare(
				"SELECT previous_at,resumed_at FROM coverage_gaps WHERE resumed_at>? AND previous_at<? ORDER BY resumed_at DESC LIMIT 21",
			)
			.bind(start, end)
			.all<{ previous_at: number; resumed_at: number }>(),
	]);
	const rows = records.results.slice(0, PAGE_SIZE);
	const more = records.results.length > PAGE_SIZE;
	const ctx: RowContext = { now: c?.last ?? Date.now() / 1000, recordStart: c?.first ?? null };
	const firstPage = !from && !to && !url.searchParams.has("before");
	const devices =
		firstPage && c?.first != null && c.last != null
			? await deviceSection(db, name, c.first, c.last)
			: null;
	const summary = devices?.html ?? "";
	let timeline = "";
	if (firstPage && c?.last != null && c.first != null && c.last - c.first >= WEEK) {
		const recent = await db
			.prepare(
				"SELECT * FROM outages WHERE station=? AND device_type='Elevator' AND (observed_end IS NULL OR observed_end>=?) ORDER BY id DESC LIMIT 101",
			)
			.bind(name, c.last - WEEK)
			.all<OutageRecord>();
		if (recent.results.length > 0 && recent.results.length <= 100)
			timeline = renderElevatorHistory({
				now: c.last,
				firstPoll: c.first,
				open: recent.results.filter((o) => o.observed_end === null),
				closedThisWeek: recent.results.filter((o) => o.observed_end !== null),
			});
	}
	const next = new URLSearchParams(filter);
	if (more) next.set("before", String(rows.at(-1)!.id));
	return html(
		name,
		"Elevator and escalator alert history",
		`${coverageNote(c)}${summary}${timeline}
	<h2 id="alerts">All alerts</h2><form method="get"><label>From<input type="date" name="from" value="${from}"></label><label>Through<input type="date" name="to" value="${to}"></label><button>Filter records</button></form>
	<p><a href="${esc(base)}/export.csv?${esc(filter.toString())}">Download CSV for this range</a></p>
	${rows.length ? `<ul class="list">${rows.map((o) => incidentRow(o, ctx)).join("")}</ul>` : "<p>No matching alerts recorded.</p>"}
	${
		gaps.results.length
			? `<details><summary>Collection gaps in this range</summary>${gaps.results.length > 20 ? "<p>Most recent 20 gaps</p>" : ""}<ul>${gaps.results
					.slice(0, 20)
					.map((g) => `<li>${time(g.previous_at)} to ${time(g.resumed_at)}</li>`)
					.join("")}</ul></details>`
			: ""
	}
	${more ? `<p><a href="?${esc(next.toString())}">Older records</a></p>` : ""}`,
		200,
		devices?.description,
	);
}
/** Alerts read for a station's device summary. Years of alerts at the busiest station fit. */
const SUMMARY_LIMIT = 2000;

/** One card per device at the station: out now or not, and how much it has been out. */
async function deviceSection(db: D1Database, station: string, first: number, last: number) {
	const { results } = await db
		.prepare(
			`SELECT id, station, device_type, device_code, header, reported_start, observed_start, observed_end, uncertain
			FROM outages WHERE station=? AND device_type IS NOT NULL ORDER BY id DESC LIMIT ?`,
		)
		.bind(station, SUMMARY_LIMIT + 1)
		.all<OutageRecord>();
	const records = results.slice(0, SUMMARY_LIMIT);
	const heading = `<h2 id="devices">Elevators and escalators</h2>`;
	const since = formatDate(first);
	if (records.length === 0)
		return {
			html: `${heading}<p>No elevator or escalator alerts recorded here since ${since}.</p>`,
			description: `No elevator or escalator alerts recorded at ${station} since ${since}.`,
		};
	const devices = summarizeDevices(records, first, last);
	const truncated =
		results.length > SUMMARY_LIMIT
			? `<p class="meta">Totals use the most recent ${SUMMARY_LIMIT} alerts.</p>`
			: "";
	const out = devices.filter((d) => d.current).length;
	const outages = devices.reduce((n, d) => n + d.outages.length, 0);
	return {
		html: `${heading}<p class="meta">Only devices with at least one TTC alert since ${since} are listed.</p>${truncated}
	<ul class="devices">${devices.map((d) => deviceCard(d, station, first)).join("")}</ul>`,
		description: `${out === 0 ? "Nothing" : out} out of service now. ${outages} elevator and escalator ${outages === 1 ? "outage" : "outages"} recorded at ${station} since ${since}.`,
	};
}

function deviceCard(d: DeviceSummary<OutageRecord>, station: string, first: number) {
	const name = d.deviceCode ? `${d.deviceType} ${d.deviceCode}` : `${d.deviceType} (unidentified)`;
	const where = describeAlert(d.latest.header, station).where;
	const atLeast = (o: { startKnown: boolean }) => (o.startKnown ? "" : "at least ");
	const recent = d.current ?? d.outages.at(-1)!;
	const length = `${atLeast(recent)}${formatDuration(recent.end - recent.start)}`;
	const gap = recent.records.some((r) => r.uncertain) ? "<small>Gap in observations</small>" : "";
	const now = d.current
		? `<p class="dev-now">Out ${length} so far<small>Since ${time(recent.start)}</small>${gap}</p>`
		: `<p class="dev-now">Last out for ${length}<small>${time(recent.start)} until the alert ended ${time(recent.end)}</small>${gap}</p>`;
	const pct = d.span > 0 ? Math.round((d.timeOut / d.span) * 100) : 0;
	const count = d.outages.length;
	const facts = [
		[`Time out since ${formatDate(first)}`, `${formatDuration(d.timeOut)} (${pct}% of the time)`],
		["Outages recorded", String(count)],
		...(count > 1 ? [["Longest", formatDuration(d.longest)]] : []),
		...(count > 2 ? [["Typical length", formatDuration(d.median)]] : []),
	];
	return `<li class="device${d.current ? " is-out" : ""}"><div class="dev-top">${lineBullets(d.latest.header, station)}<h3><a href="${incidentPath(d.latest.id)}">${esc(name)}</a></h3><span class="badge${d.current ? " out" : ""}">${d.current ? "Out now" : "No current alert"}</span></div>
	<span class="where">${esc(where)}</span>${now}
	<dl class="facts">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl></li>`;
}

function csvCell(value: string | number | null) {
	let s = String(value ?? "");
	if (/^[\s]*[=+@-]/.test(s)) s = "'" + s;
	return '"' + s.replaceAll('"', '""') + '"';
}
function iso(t: number | null) {
	return t === null ? "" : new Date(t * 1000).toISOString();
}
function exportCsv(
	query: (cursor: number, limit: number) => Promise<D1Result<OutageRecord>>,
	origin: string,
) {
	const encode = new TextEncoder();
	let cursor = Number.MAX_SAFE_INTEGER;
	const stream = new ReadableStream<Uint8Array>({
		start(ctrl) {
			ctrl.enqueue(
				encode.encode(
					"record_url,ttc_alert_id,station,device_type,device_code,ttc_wording,ttc_period_start_utc,ttc_period_end_utc,first_observed_active_utc,first_observed_inactive_utc,observation_gap,source,licence,licence_url\r\n",
				),
			);
		},
		async pull(ctrl) {
			const { results } = await query(cursor, 100);
			const lines = results.map(
				(o) =>
					[
						origin + incidentPath(o.id),
						o.alert_id,
						o.station,
						o.device_type,
						o.device_code,
						o.header,
						iso(o.reported_start),
						iso(o.reported_end),
						iso(o.observed_start),
						iso(o.observed_end),
						o.uncertain,
						FEED,
						LICENCE,
						LICENCE_URL,
					]
						.map(csvCell)
						.join(",") + "\r\n",
			);
			if (lines.length) ctrl.enqueue(encode.encode(lines.join("")));
			if (results.length < 100) ctrl.close();
			else cursor = results.at(-1)!.id;
		},
	});
	return new Response(stream, {
		headers: {
			"content-type": "text/csv; charset=utf-8",
			"content-disposition": 'attachment; filename="ttc-station-alerts.csv"',
			link: `<${LICENCE_URL}>; rel="license"`,
		},
	});
}

async function weekly(url: URL, db: D1Database) {
	const c = await coverage(db);
	const lastDay = c?.last == null ? localDay(Date.now() / 1000) : localDay(c.last);
	const through = url.searchParams.get("through") ?? shiftDay(lastDay, -1);
	if (dayStart(through) === null || through >= lastDay)
		return bad("Choose a week ending before the latest recorded day.");
	const firstDay = shiftDay(through, -6),
		start = dayStart(firstDay)!,
		end = dayStart(shiftDay(through, 1))!;
	const title = "Weekly station brief";
	if (c?.first == null || start < c.first)
		return html(
			title,
			"Elevator alert observations",
			`${coverageNote(c)}<p>No full week of records for these dates.</p>`,
		);
	const { results } = await db
		.prepare(`WITH window_records AS MATERIALIZED (
			SELECT station, device_code, MAX(observed_start, ?2) AS begins,
				MIN(COALESCE(observed_end, ?1), ?1) AS ends
			FROM outages WHERE device_type='Elevator' AND station IS NOT NULL AND observed_start<?1
				AND (observed_end IS NULL OR observed_end>?2)
		)
		SELECT a.station, a.device_code, COUNT(*) AS episodes, MAX(EXISTS(
			SELECT 1 FROM window_records b WHERE b.station=a.station AND b.device_code<>a.device_code
				AND a.begins<b.ends AND b.begins<a.ends
		)) AS overlapping FROM window_records a GROUP BY a.station,a.device_code ORDER BY a.station,a.device_code`)
		.bind(end, start)
		.all<{ station: string; device_code: string; episodes: number; overlapping: number }>();
	const count = new Set(results.map((r) => r.station)).size;
	const healthy = await db
		.prepare("SELECT COALESCE(SUM(healthy),0) AS total FROM poll_hours WHERE hour>=? AND hour<?")
		.bind(start, end)
		.first<number>("total");
	return html(
		title,
		`${firstDay} through ${through}`,
		`<p class="meta"><a href="/weekly?through=${through}">Permanent link for this week</a></p><h2>${count} station${count === 1 ? "" : "s"} with elevator alerts</h2><p>${healthy} of ${(end - start) / 60} scheduled readings</p>
	<ul>${results.map((r) => `<li><a href="${esc(stationPath(r.station))}?from=${firstDay}&amp;to=${through}">${r.device_code ? `Elevator ${esc(r.device_code)}` : "Elevator"} at ${esc(r.station)}</a> · ${r.episodes} alert episode${r.episodes === 1 ? "" : "s"}${r.overlapping ? " · overlapped another elevator notice" : ""}</li>`).join("")}</ul>`,
		200,
		weeklyDescription(count, results, start, end),
	);
}

/** "27 stations with elevator alerts, 23 November 2026 to 29 November 2026. 44 alert episodes on 40 elevators." */
export function weeklyDescription(
	stations: number,
	devices: { episodes: number }[],
	start: number,
	end: number,
): string {
	const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
	const range = `${formatDate(start)} to ${formatDate(end - 1)}`;
	if (stations === 0) return `No elevator alerts recorded, ${range}.`;
	const episodes = devices.reduce((n, d) => n + d.episodes, 0);
	return `${plural(stations, "station")} with elevator alerts, ${range}. ${plural(episodes, "alert episode")} on ${plural(devices.length, "elevator")}.`;
}
