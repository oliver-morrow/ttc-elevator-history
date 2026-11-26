import {
	escapeHtml as esc,
	formatAgo,
	formatClock,
	formatDate,
	formatDateTime,
} from "./describe.ts";
import { outageLength, outageStart } from "./durations.ts";
import {
	documentPage,
	incidentPath,
	incidentRow,
	outageHeadline,
	type RowContext,
} from "./layout.ts";
import table from "../data/station-lines.json";
import type { OutageRecord, PageData } from "./page-data.ts";
const STALE_AFTER_S = 300;
const PAGE_NOTICE = "<!--page-notice-->";
const AGO = /<span class="ago">\([^)]*\)<\/span>/;
export function renderPage(d: PageData): string {
	const stations = [...new Set([...Object.keys(table.stations), ...d.stations])].sort((a, b) =>
		a.localeCompare(b, "en"),
	);
	const ctx: RowContext = { now: d.lastHealthyPoll ?? d.now, recordStart: d.firstPoll };
	// Longest out first: the earliest start leads.
	const open = [...d.open].sort((a, b) => outageStart(a) - outageStart(b) || a.id - b.id);
	const elevator = open.filter((o) => o.device_type === "Elevator");
	const escalator = open.filter((o) => o.device_type === "Escalator");
	const unknown = open.filter((o) => !o.device_type);
	const since =
		d.firstPoll === null
			? "Recording has not started."
			: "How long each elevator has been out, recorded since " + formatDate(d.firstPoll) + ".";
	return documentPage(
		"TTC elevator outages",
		since,
		`${lastReading(d)}${PAGE_NOTICE}${d.lastHealthyPoll === null ? "" : lede(elevator, ctx)}
${section("elevators", "Elevators out of service now", elevator, false, ctx)}
<h2>Find a station</h2>
<form action="/station" method="get"><label>Station<select required name="name"><option value="">Choose a station</option>${stations.map((n) => `<option>${esc(n)}</option>`).join("")}</select></label><button>View history</button></form>
${section("escalators", "Escalators out of service now", escalator, true, ctx)}
${unknown.length ? section("other", "Other accessibility alerts", unknown, true, ctx) : ""}
${section("back", "Alerts ended in the last 7 days", d.closedThisWeek, true, ctx)}
<h2>Data and links</h2>
<p><a href="https://www.ttc.ca/service-alerts">TTC service alerts</a> · <a href="/weekly">Weekly station brief</a> · <a href="/api/outages/open">Open alerts JSON</a> · <a href="/api/outages/recent">Recent alerts JSON</a> · <a href="/api/status">Collector status</a></p>`,
		true,
	);
}
/** "4 elevators out of service at 3 stations. Out longest: Elevator 5D1L at Castle Frank, 11 days so far." */
function lede(elevators: OutageRecord[], ctx: RowContext): string {
	const devices = new Set(elevators.map((o) => `${o.station}|${o.device_code}`)).size;
	if (devices === 0)
		return `<p class="lede"><strong>No elevator outages</strong> in the latest reading.</p>`;
	const stations = new Set(elevators.map((o) => o.station)).size;
	const longest = elevators.reduce((a, b) =>
		outageLength(b, ctx.now) > outageLength(a, ctx.now) ? b : a,
	);
	const where = [
		longest.device_code ? `Elevator ${longest.device_code}` : "An elevator",
		longest.station ? `at ${longest.station}` : "",
	]
		.filter(Boolean)
		.join(" ");
	const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
	return `<p class="lede"><strong>${plural(devices, "elevator")} out of service</strong> at ${plural(stations, "station")}. Out longest: <a href="${incidentPath(longest.id)}">${esc(where)}</a>, ${outageHeadline(longest, ctx).replace(/^Out /, "")}.</p>`;
}
function section(
	id: string,
	title: string,
	rows: OutageRecord[],
	folded: boolean,
	ctx: RowContext,
) {
	const heading = `<h2 id="${id}">${title} <span class="count">${rows.length}</span></h2>`;
	const list = rows.length
		? `<ul class="list">${rows.map((o) => incidentRow(o, ctx)).join("")}</ul>`
		: "<p>No matching alerts recorded.</p>";
	return folded && rows.length
		? `<details class="fold"><summary>${heading}</summary>${list}</details>`
		: heading + list;
}
/**
 * The page is rendered once a minute and served from storage. At request time this
 * updates how long ago the last reading was, and warns when the stored page itself
 * has stopped updating.
 */
export function freshen(
	html: string,
	lastHealthyPoll: number | null,
	renderedAt: number,
	now: number,
): string {
	let out =
		lastHealthyPoll === null
			? html
			: html.replace(AGO, `<span class="ago">(${formatAgo(now - lastHealthyPoll)})</span>`);
	if (now - renderedAt > STALE_AFTER_S) {
		out = out.replace(
			PAGE_NOTICE,
			`<p class="stale">This page hasn't updated since ${formatDateTime(renderedAt)}.</p>`,
		);
	}
	return out;
}

function lastReading(d: PageData): string {
	const last = d.lastHealthyPoll;
	if (last === null) return `<p class="meta">No readings yet.</p>`;
	const stale =
		d.now - last > STALE_AFTER_S
			? `<p class="stale">No reading since ${formatDateTime(last)}.</p>`
			: "";
	return `<p class="meta">Last reading ${formatClock(last)} <span class="ago">(${formatAgo(d.now - last)})</span>.</p>${stale}`;
}
