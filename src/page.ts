import {
	describeAlert,
	escapeHtml as esc,
	formatAgo,
	formatClock,
	formatCount,
	formatDate,
	formatDateTime,
	formatDuration,
} from "./describe.ts";
import type { OutageRecord, PageData } from "./page-data.ts";

/** A reading older than this is shown as stale. */
const STALE_AFTER_S = 300;

const SECTIONS = [
	["summary", "Summary"],
	["out-now", "Out of service now"],
	["back", "Back in service"],
	["stations", "Station records"],
	["method", "Method and gaps"],
	["data", "Data"],
] as const;

export function renderPage(d: PageData): string {
	return `<!doctype html>
<html lang="en-CA">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TTC elevator and escalator outages: unofficial record</title>
<meta name="description" content="An unofficial minute-by-minute record of TTC elevator and escalator outages, built from the TTC's public accessibility feed.">
<meta name="theme-color" content="#F4F5F2">
<link rel="preload" href="/fonts/atkinson-hyperlegible-next-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/atkinson-hyperlegible-mono-latin.woff2" as="font" type="font/woff2" crossorigin>
<style>${CSS}</style>
</head>
<body>
<a class="skip" href="#record">Skip to the record</a>
<header class="mast">
<p><strong>Independent record</strong> · Unofficial · Not affiliated with the TTC</p>
<p>Source: TTC GTFS-RT accessibility feed, read every minute</p>
</header>
<div class="page">
${contents("rail")}
<main id="record">
${titleBlock(d)}
${summary(d)}
${outNow(d)}
${backInService(d)}
${stationRecords(d)}
${method(d)}
${data()}
</main>
</div>
<footer class="foot">
<p>Unofficial record. Not affiliated with the Toronto Transit Commission. Built from the TTC's public GTFS-RT accessibility feed.</p>
<p>Page generated ${formatDateTime(d.now)} Toronto time.</p>
</footer>
</body>
</html>`;
}

const PAGE_NOTICE = "<!--page-notice-->";
const AGO = /<span class="ago">\([^)]*\)<\/span>/;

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
			`<p class="stale" role="status">This page last updated at ${formatDateTime(renderedAt)}. The figures below may be out of date.</p>`,
		);
	}
	return out;
}

function contents(variant: "rail" | "inline"): string {
	const items = SECTIONS.map(
		([id, label], i) => `<li><a href="#${id}"><span>${i + 1}</span>${label}</a></li>`,
	).join("");
	// On narrow screens the contents fold to one line so the summary reaches the first screen.
	return variant === "rail"
		? `<nav class="toc toc-rail" aria-label="Contents"><p class="toc-h">Contents</p><ol>${items}</ol></nav>`
		: `<nav class="toc toc-inline" aria-label="Contents"><details><summary>Contents</summary><ol>${items}</ol></details></nav>`;
}

function titleBlock(d: PageData): string {
	const since =
		d.firstPoll === null
			? "Recording starts with the first reading."
			: `Recording since ${formatDate(d.firstPoll)}.`;
	const last = d.lastHealthyPoll;
	const meta =
		last === null
			? `<li>No readings yet</li>`
			: `<li>Last reading <b>${formatClock(last)}</b> <span class="ago">(${formatAgo(d.now - last)})</span></li>
<li>Readings in the last 24 hours <b>${formatCount(d.readings24h)}</b> of ${formatCount(d.expected24h)}</li>
<li>Times are Toronto time</li>`;
	const stale =
		last !== null && d.now - last > STALE_AFTER_S
			? `<p class="stale" role="status">No reading since ${formatDateTime(last)}. The figures below may be out of date.</p>`
			: "";
	return `<header class="title">
<h1>TTC elevator and escalator outages</h1>
<p class="stand">A minute-by-minute record of what the TTC reports as out of service. ${since}</p>
<ul class="meta">${meta}</ul>
${stale}${PAGE_NOTICE}
${contents("inline")}
</header>`;
}

function section(id: string, body: string, note = ""): string {
	const index = SECTIONS.findIndex(([sectionId]) => sectionId === id);
	const [, label] = SECTIONS[index];
	return `<section class="sec" id="${id}" aria-labelledby="${id}-h">
<div class="body">
<h2 id="${id}-h"><a class="n" href="#${id}">${index + 1}</a>${label}</h2>
${body}
</div>
${note ? `<aside class="note">${note}</aside>` : ""}
</section>`;
}

function summary(d: PageData): string {
	if (d.lastHealthyPoll === null) {
		return section("summary", `<p class="lede">The collector has not recorded a reading yet.</p>`);
	}
	const elevators = d.open.filter((o) => o.device_type === "Elevator").length;
	const escalators = d.open.filter((o) => o.device_type === "Escalator").length;
	const longest = [...d.open].sort((a, b) => startOf(a) - startOf(b))[0];
	const counts = [
		elevators ? `<a href="#elevators">${plural(elevators, "elevator")}</a>` : "",
		escalators ? `<a href="#escalators">${plural(escalators, "escalator")}</a>` : "",
	]
		.filter(Boolean)
		.join(" and ");
	const lede = longest
		? `At ${formatClock(d.lastHealthyPoll)} the TTC listed <a href="#out-now">${plural(d.open.length, "device")}</a> as out of service${counts ? `: ${counts}` : ""}. ${longestSentence(longest)}`
		: `At ${formatClock(d.lastHealthyPoll)} the TTC listed no elevators or escalators as out of service.`;
	const figures = `<dl class="figs">
<div><dt>Out of service now</dt><dd><a href="#out-now">${formatCount(d.open.length)}</a></dd></div>
<div><dt>Elevators</dt><dd>${elevators ? `<a href="#elevators">${elevators}</a>` : "0"}</dd></div>
<div><dt>Escalators</dt><dd>${escalators ? `<a href="#escalators">${escalators}</a>` : "0"}</dd></div>
<div><dt>Ended, past 7 days</dt><dd>${d.closedThisWeek.length ? `<a href="#back">${formatCount(d.closedThisWeek.length)}</a>` : "0"}</dd></div>
<div><dt>Recorded so far</dt><dd>${formatCount(d.totalRecorded)}</dd></div>
</dl>`;
	return section("summary", `<p class="lede">${lede}</p>${figures}`, summaryNote(longest, d));
}

/** The margin annotates the longest outage when it predates this record. */
function summaryNote(longest: OutageRecord | undefined, d: PageData): string {
	if (
		longest?.reported_start == null ||
		d.firstPoll === null ||
		longest.reported_start >= d.firstPoll
	) {
		return "Some outages began before this record did. Their start dates are the TTC's own, and are labelled that way.";
	}
	return `<p><a class="no" href="#r${longest.id}">Record ${longest.id}</a></p>
<p>The TTC lists this outage as starting ${formatDate(longest.reported_start)}. This record began on ${formatDate(d.firstPoll)}, so its own observation starts there.</p>`;
}

function longestSentence(o: OutageRecord): string {
	const device = `${(o.device_type ?? "device").toLowerCase()} ${o.device_code ?? ""}`.trim();
	const where = o.station ? ` at ${esc(o.station)}` : "";
	return o.reported_start !== null
		? `The longest listed outage, ${esc(device)}${where}, has been out since ${formatDate(o.reported_start)} by the TTC's own date.`
		: `The longest, ${esc(device)}${where}, has been out since at least ${formatDateTime(o.observed_start)}, when this record first saw it.`;
}

function outNow(d: PageData): string {
	if (d.open.length === 0) {
		return section(
			"out-now",
			`<p>No elevators or escalators are listed as out of service right now.</p>`,
		);
	}
	const groups: [string, string, OutageRecord[]][] = [
		["elevators", "Elevators", d.open.filter((o) => o.device_type === "Elevator")],
		["escalators", "Escalators", d.open.filter((o) => o.device_type === "Escalator")],
		["other", "Other alerts", d.open.filter((o) => o.device_type === null)],
	];
	const bodies = groups
		.filter(([, , rows]) => rows.length > 0)
		.map(([id, label, rows]) => {
			const sorted = [...rows].sort((a, b) => startOf(a) - startOf(b));
			return `<tbody id="${id}" role="rowgroup"><tr class="group" role="row"><th colspan="4" scope="rowgroup" role="rowheader">${label} · ${rows.length}</th></tr>
${sorted.map((o) => openRow(o, d)).join("\n")}</tbody>`;
		})
		.join("\n");
	const table = `<table class="rec rec-open" role="table">
<caption>Devices the TTC lists as out of service, longest first</caption>
<colgroup><col class="c-no"><col class="c-device"><col><col class="c-since"></colgroup>
<thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Record</th><th scope="col" role="columnheader">Station and device</th><th scope="col" role="columnheader">Where</th><th scope="col" role="columnheader">Out since</th></tr></thead>
${bodies}
</table>`;
	return section("out-now", table, legend());
}

function openRow(o: OutageRecord, d: PageData): string {
	const wording = describeAlert(o.header, o.station);
	const earlier = (d.earlierWording.get(o.alert_id) ?? [])
		.map(
			(v) =>
				`<p class="earlier"><span class="sr">Earlier wording: </span><del>${esc(v.header)}</del></p>`,
		)
		.join("");
	const fromTtc = o.reported_start !== null;
	const expected =
		o.reported_end === null
			? ""
			: `<span class="sub">TTC ${o.reported_end < d.now ? "expected it back" : "expects it back"} ${formatDate(o.reported_end)}</span>`;
	// Every row here is out of service; only an uncertain one needs a mark.
	const uncertain = o.uncertain ? `<span class="sub">${mark("uncertain")}</span>` : "";
	return `<tr id="r${o.id}" role="row">
<td class="no" role="cell"><a href="#r${o.id}" aria-label="Record ${o.id}">${o.id}</a></td>
<td role="cell" data-label="Station and device">${stationDevice(o)}</td>
<td role="cell" data-label="Where">${esc(wording.where)}${wording.reason ? `<span class="reason">${esc(wording.reason)}</span>` : ""}${earlier}</td>
<td role="cell" data-label="Out since"><span class="dt">${formatDateTime(startOf(o))}</span><span class="sub">${fromTtc ? "TTC's date" : "First seen here"}, out ${formatDuration(d.now - startOf(o))}</span>${expected}${uncertain}</td>
</tr>`;
}

function backInService(d: PageData): string {
	const note =
		"Each time is the first reading that showed the change, so durations are accurate to about a minute.";
	if (d.closedThisWeek.length === 0) {
		const since =
			d.firstPoll === null ? "" : ` since recording began on ${formatDate(d.firstPoll)}`;
		return section(
			"back",
			`<p>No outages have ended${since}. An outage appears here when the TTC removes its alert.</p>`,
			note,
		);
	}
	const rows = d.closedThisWeek
		.map(
			(o) => `<tr id="r${o.id}" role="row">
<td class="no" role="cell"><a href="#r${o.id}" aria-label="Record ${o.id}">${o.id}</a></td>
<td role="cell" data-label="Station and device">${stationDevice(o)}</td>
<td role="cell" data-label="Out, then back"><span class="dt">${formatDateTime(startOf(o))}</span><span class="sub">${o.reported_start !== null ? "TTC's date" : "First seen here"}</span><span class="dt back">to ${formatDateTime(o.observed_end ?? d.now)}</span></td>
<td role="cell" data-label="Lasted" class="dur">${formatDuration((o.observed_end ?? d.now) - startOf(o))}</td>
<td role="cell" data-label="Status">${o.uncertain ? mark("uncertain") : mark("closed")}</td>
</tr>`,
		)
		.join("\n");
	const table = `<table class="rec rec-back" role="table">
<caption>Outages that ended in the last 7 days, most recent first</caption>
<colgroup><col class="c-no"><col class="c-device"><col><col class="c-dur"><col class="c-status"></colgroup>
<thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Record</th><th scope="col" role="columnheader">Station and device</th><th scope="col" role="columnheader">Out, then back</th><th scope="col" role="columnheader">Lasted</th><th scope="col" role="columnheader">Status</th></tr></thead>
<tbody role="rowgroup">${rows}</tbody>
</table>`;
	return section("back", table, note);
}

function stationRecords(d: PageData): string {
	const recent = [...d.open, ...d.closedThisWeek].sort((a, b) => startOf(b) - startOf(a));
	if (recent.length === 0) {
		return section("stations", `<p>No outages open now or ended in the last 7 days.</p>`);
	}
	const byStation = new Map<string, OutageRecord[]>();
	for (const o of recent) {
		const key = o.station ?? "Other alerts";
		byStation.set(key, [...(byStation.get(key) ?? []), o]);
	}
	const stations = [...byStation.entries()].sort(([a, ra], [b, rb]) => {
		const openDiff = openCount(rb) - openCount(ra);
		return openDiff !== 0 ? openDiff : a.localeCompare(b);
	});
	const items = stations
		.map(([name, records]) => {
			const open = openCount(records);
			const ended = records.length - open;
			const counts = [open ? `${open} out now` : "", ended ? `${ended} ended this week` : ""]
				.filter(Boolean)
				.join(" · ");
			const list = records
				.map((o) => {
					const end =
						o.observed_end === null
							? "still out"
							: `${formatDateTime(o.observed_end)} (${formatDuration(o.observed_end - startOf(o))})`;
					return `<li><a class="no" href="#r${o.id}">${o.id}</a>${deviceHtml(o)}<span>${formatDateTime(startOf(o))} to ${end}</span></li>`;
				})
				.join("");
			return `<details><summary><span class="st">${esc(name)}</span><span class="counts">${counts}</span></summary><ol>${list}</ol></details>`;
		})
		.join("\n");
	return section(
		"stations",
		`<p>Outages open now or ended in the last 7 days, by station. Open a station to see them. The full history is in the data below.</p><div class="stations">${items}</div>`,
	);
}

function method(d: PageData): string {
	const coverage =
		d.expected24h === 0
			? "The collector has not made a reading yet."
			: `In the last 24 hours the collector made ${formatCount(d.readings24h)} of ${formatCount(d.expected24h)} expected readings.`;
	const failure =
		d.lastError === null
			? ""
			: ` ${plural(d.unhealthy24h, "reading")} failed. The most recent failure, at ${formatClock(d.lastError.polled_at)}, was: <code>${esc(d.lastError.error)}</code>.`;
	return section(
		"method",
		`<p>A small program reads the TTC's public accessibility feed once a minute. An outage opens at the first reading that lists a device as out of service, and closes at the first reading that no longer does.</p>
<p>A failed or stale reading changes nothing, so an outage never looks fixed just because the feed was down. When readings stop for more than five minutes, any outage open across the gap is marked uncertain.</p>
<p>The record measures what the TTC reports, not what riders find at the station. Start dates before this record began are the TTC's own. Planned work only counts once it starts.</p>
<p>${coverage}${failure}</p>`,
	);
}

function data(): string {
	return section(
		"data",
		`<p>The record is available as JSON.</p>
<ul class="links">
<li><a href="/api/outages/open">Outages out of service now</a> <span class="code">/api/outages/open</span></li>
<li><a href="/api/outages/recent?days=7">Outages active in the last 7 days</a> <span class="code">/api/outages/recent?days=7</span></li>
<li><a href="/api/status">Collector status</a> <span class="code">/api/status</span></li>
</ul>
<p>Times are unix seconds (UTC). The TTC's reuse terms for the underlying feed are not yet confirmed.</p>`,
	);
}

function legend(): string {
	return `<p class="legend-h">Record numbers</p>
<p>Each outage keeps its record number permanently, so a row can be cited by it.</p>
<p class="legend-h">Uncertain times</p>
<p>${mark("uncertain")} means readings stopped for more than five minutes while the outage was open, so its times are approximate.</p>`;
}

function mark(kind: "open" | "uncertain" | "closed"): string {
	const label = { open: "Out of service", uncertain: "Uncertain", closed: "Back in service" }[kind];
	return `<span class="mark mark-${kind}"><i aria-hidden="true"></i>${label}</span>`;
}

function stationDevice(o: OutageRecord): string {
	return `<strong>${esc(o.station ?? "Unknown station")}</strong>${deviceHtml(o)}`;
}

/** "Elevator 5D1L", with the code set in the mono face and never split across lines. */
function deviceHtml(o: OutageRecord): string {
	return o.device_type && o.device_code
		? `<span class="device">${esc(o.device_type)} <span class="dc">${esc(o.device_code)}</span></span>`
		: `<span class="device">Device not named</span>`;
}

function startOf(o: OutageRecord): number {
	return o.reported_start ?? o.observed_start;
}

function openCount(records: OutageRecord[]): number {
	return records.filter((o) => o.observed_end === null).length;
}

function plural(n: number, word: string): string {
	return `${formatCount(n)} ${word}${n === 1 ? "" : "s"}`;
}

const FONT_RANGE_LATIN =
	"U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";

const CSS = `
@font-face{font-family:"Atkinson Hyperlegible Next";src:url(/fonts/atkinson-hyperlegible-next-latin.woff2) format("woff2");font-weight:200 800;font-display:swap;unicode-range:${FONT_RANGE_LATIN}}
@font-face{font-family:"Atkinson Hyperlegible Next";src:url(/fonts/atkinson-hyperlegible-next-latin-ext.woff2) format("woff2");font-weight:200 800;font-display:swap;unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF}
@font-face{font-family:"Atkinson Hyperlegible Mono";src:url(/fonts/atkinson-hyperlegible-mono-latin.woff2) format("woff2");font-weight:200 800;font-display:swap;unicode-range:${FONT_RANGE_LATIN}}
@font-face{font-family:"Atkinson Hyperlegible Mono";src:url(/fonts/atkinson-hyperlegible-mono-latin-ext.woff2) format("woff2");font-weight:200 800;font-display:swap;unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1E00-1E9F,U+20A0-20AB,U+20AD-20C0,U+2C60-2C7F,U+A720-A7FF}
:root{--paper:#F4F5F2;--ink:#17191C;--soft:#4C5158;--blue:#2436B0;--rule:#C9CCC4;--tint:#E2E6F6;color-scheme:light}
*{box-sizing:border-box}
html{background:var(--paper);color:var(--ink);font:400 17px/1.6 "Atkinson Hyperlegible Next",system-ui,sans-serif;-webkit-text-size-adjust:100%;scrollbar-color:var(--rule) var(--paper);-webkit-tap-highlight-color:rgba(36,54,176,.15);touch-action:manipulation}
body{margin:0}
::selection{background:var(--blue);color:#fff}
a{color:var(--blue);text-decoration-thickness:1px;text-underline-offset:.2em}
a:hover{text-decoration-thickness:2px}
:focus-visible{outline:3px solid var(--blue);outline-offset:3px}
code,.code,.dc,.no,.dt,.meta b,.figs dd,.n,.toc a span{font-family:"Atkinson Hyperlegible Mono",ui-monospace,monospace;font-variant-numeric:tabular-nums}
.sr,caption{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.skip{position:absolute;left:16px;top:-48px;background:var(--ink);color:#fff;padding:8px 14px;z-index:2}
.skip:focus{top:8px}
.mast{display:flex;justify-content:space-between;flex-wrap:wrap;gap:4px 24px;padding:10px max(16px,4vw);border-bottom:3px solid var(--blue);font-size:14px}
.mast p{margin:0}
.mast strong{color:var(--blue)}
.page{display:grid;grid-template-columns:184px minmax(0,1fr);gap:0 56px;max-width:1360px;margin:0 auto;padding:32px max(16px,4vw) 0}
.toc{font-size:15px}
.toc-rail{position:sticky;top:24px;align-self:start;padding-top:8px}
.toc-inline{display:none}
.toc-h{font-size:13px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--soft);margin:0 0 10px}
.toc ol{list-style:none;margin:0;padding:0;border-left:1px solid var(--rule)}
.toc a{display:block;padding:7px 0 7px 14px;color:var(--ink);text-decoration:none}
.toc a:hover{color:var(--blue);text-decoration:underline}
.toc a span{color:var(--blue);margin-right:10px}
.title{max-width:760px}
h1{font-size:clamp(2.1rem,1.5rem + 2.4vw,2.9rem);line-height:1.08;font-weight:800;letter-spacing:-.015em;margin:0;text-wrap:balance}
.stand{font-size:1.15rem;color:var(--soft);max-width:60ch;margin:16px 0 20px;text-wrap:pretty}
.meta{display:flex;flex-wrap:wrap;gap:6px 28px;list-style:none;margin:0;padding:10px 0;font-size:14px;border-top:1px solid var(--ink);border-bottom:1px solid var(--rule)}
.meta b{font-weight:600}
.stale{border:2px solid var(--ink);padding:12px 16px;margin:16px 0 0;font-weight:700}
.sec{display:grid;grid-template-columns:minmax(0,760px) minmax(0,250px);gap:0 48px;margin-top:44px;scroll-margin-top:24px}
.sec > .body{min-width:0}
h2{display:flex;gap:14px;align-items:baseline;font-size:1.45rem;line-height:1.25;margin:0 0 14px}
h2 .n{color:var(--blue);font-size:1rem;font-weight:600}
.body > p{max-width:34rem;margin:0 0 14px;text-wrap:pretty}
.lede{font-size:1.08rem}
.note{font-size:14px;color:var(--soft);border-top:2px solid var(--blue);padding-top:10px;align-self:start;margin-top:52px}
.note p{margin:0 0 6px}
.legend-h{font-weight:700;color:var(--ink)}
.figs{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));margin:20px 0 0;border-top:1px solid var(--ink);border-bottom:1px solid var(--rule)}
.figs div{padding:10px 14px 10px 0}
.figs div + div{border-left:1px solid var(--rule);padding-left:14px}
.figs dt{font-size:13px;line-height:1.3;color:var(--soft)}
.figs dd{margin:4px 0 0;font-size:1.25rem;font-weight:600}
.rec{width:100%;border-collapse:collapse;font-size:15px;line-height:1.45}
.rec th{text-align:left;font-size:13px;font-weight:700;letter-spacing:.03em;color:var(--soft);padding:6px 12px 6px 0;border-bottom:1px solid var(--ink)}
.rec .group th{padding-top:22px;font-size:14px;color:var(--ink);letter-spacing:0}
.rec td{padding:12px 12px 12px 0;border-bottom:1px solid var(--rule);vertical-align:top}
.rec td:last-child,.rec th:last-child{padding-right:0}
.no{width:52px}
.no a,a.no{font-weight:600;text-decoration:none}
.no a:hover,a.no:hover{text-decoration:underline}
.code{display:block;font-size:14px;color:var(--soft)}
.device{display:block;font-size:14px;color:var(--soft);white-space:nowrap}
.dc{color:var(--ink)}
.rec .c-no{width:68px}
.rec .c-device{width:190px}
.rec-open .c-since{width:240px}
.rec-back .c-dur{width:110px}
.rec-back .c-status{width:160px}
.dt.back{display:block;margin-top:6px}
.dur{white-space:nowrap}
.sub .mark{font-size:13px;color:var(--ink)}
.toc-inline details{border-top:1px solid var(--rule);border-bottom:1px solid var(--rule)}
.toc-inline summary{display:flex;align-items:center;gap:10px;padding:10px 0;cursor:pointer;font-weight:700;list-style:none}
.toc-inline summary::-webkit-details-marker{display:none}
.toc-inline summary::before{content:"";width:7px;height:7px;border-right:2px solid var(--blue);border-bottom:2px solid var(--blue);transform:translateY(-2px) rotate(45deg);transition:transform .16s cubic-bezier(.2,.8,.2,1)}
.toc-inline details[open] summary::before{transform:translateY(1px) rotate(-135deg)}
.toc-inline ol{padding-bottom:8px}
.sub,.reason{display:block;font-size:13px;color:var(--soft);margin-top:2px}
.dt{white-space:nowrap;font-size:14px;font-weight:500}
.earlier{margin:6px 0 0;font-size:13px;color:var(--soft)}
del{text-decoration-color:var(--ink)}
tbody:target td,tr:target td,#out-now:target td,#back:target td{background:var(--tint)}
tbody:target .group th,#out-now:target .group th{color:var(--blue)}
#stations:target .stations{background:var(--tint);box-shadow:0 0 0 10px var(--tint)}
tbody,tr{scroll-margin-top:24px}
.n{text-decoration:none}
.n:hover{text-decoration:underline}
.mark{display:inline-flex;align-items:center;gap:8px;font-size:14px;white-space:nowrap}
.mark i{width:12px;height:12px;flex:none;border:2px solid currentColor;border-radius:50%}
.mark-open i{background:currentColor}
.mark-uncertain i{background:linear-gradient(90deg,currentColor 50%,transparent 50%)}
.stations{border-top:1px solid var(--ink);margin-top:6px}
.stations details{border-bottom:1px solid var(--rule)}
.stations summary{display:flex;align-items:baseline;gap:16px;padding:12px 0;cursor:pointer;list-style:none}
.stations summary::-webkit-details-marker{display:none}
.stations summary::before{content:"";width:8px;height:8px;flex:none;border-right:2px solid var(--blue);border-bottom:2px solid var(--blue);transform:translateY(-2px) rotate(-45deg);transition:transform .16s cubic-bezier(.2,.8,.2,1)}
.stations details[open] summary::before{transform:translateY(-4px) rotate(45deg)}
.st{font-weight:700}
.counts{margin-left:auto;font-size:14px;color:var(--soft);text-align:right}
.stations ol{list-style:none;margin:0 0 14px;padding:0 0 0 24px}
.stations li{display:grid;grid-template-columns:52px minmax(0,180px) 1fr;gap:4px 12px;padding:5px 0;font-size:15px}
.stations li .code{font-size:14px}
.links{list-style:none;margin:0 0 14px;padding:0;border-top:1px solid var(--rule);max-width:66ch}
.links li{display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 16px;padding:9px 0;border-bottom:1px solid var(--rule)}
code{font-size:.92em;overflow-wrap:anywhere}
.foot{max-width:1360px;margin:72px auto 0;padding:18px max(16px,4vw) 40px;border-top:1px solid var(--ink);font-size:14px;color:var(--soft)}
.foot p{margin:0 0 4px;max-width:38rem;text-wrap:pretty}
@media (max-width:1100px){
.page{grid-template-columns:minmax(0,1fr);padding-top:32px}
.toc-rail{display:none}
.toc-inline{display:block;margin-top:20px}
.toc-inline ol{border:0}
.toc-inline a{padding:7px 0}
.sec{grid-template-columns:minmax(0,1fr);margin-top:44px}
.figs{grid-template-columns:minmax(0,1fr);max-width:560px;border-bottom:0}
.figs div{display:flex;justify-content:space-between;gap:24px;padding:9px 0;border-bottom:1px solid var(--rule)}
.figs div + div{border-left:0;padding-left:0}
.figs dt{font-size:inherit;color:var(--ink)}
.figs dd{margin:0;font-size:inherit}
.note{margin-top:16px;max-width:66ch}
}
@media (max-width:720px){
html{font-size:16px}
.mast{font-size:13px;padding-top:8px;padding-bottom:8px}
.page{padding-top:24px}
.stand{font-size:1.05rem;margin:12px 0 16px}
.sec{margin-top:36px}
.rec thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.rec,.rec tbody{display:block}
.rec tr{display:grid;grid-template-columns:44px minmax(0,1fr);gap:6px 12px;padding:12px 0;border-bottom:1px solid var(--rule)}
.rec td{display:block;border:0;padding:0;grid-column:2}
.rec td.no{grid-column:1;grid-row:1 / span 5;width:auto}
.rec td[data-label]::before{content:attr(data-label);display:block;font-size:12px;font-weight:700;letter-spacing:.03em;color:var(--soft)}
.rec td[data-label="Station and device"]::before{content:none}
.rec .group{display:block;padding:20px 0 6px;border-bottom:1px solid var(--ink)}
.rec .group th{display:block;padding:0;border:0}
.dt{white-space:normal}
.stations li{grid-template-columns:44px minmax(0,1fr)}
.stations li > span:last-child{grid-column:2}
.counts{font-size:13px}
}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
@media print{.toc,.skip{display:none}.page{display:block}.sec{display:block}html{background:#fff}}
`;
