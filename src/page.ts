import {
	describeAlert,
	escapeHtml as esc,
	formatAgo,
	formatClock,
	formatDate,
	formatDateTime,
	formatDuration,
	formatShortDate,
} from "./describe.ts";
import { HISTORY_CSS, renderElevatorHistory } from "./history.ts";
import { lineBullets } from "./lines.ts";
import type { OutageRecord, PageData } from "./page-data.ts";

/** A reading or a stored page older than this is flagged as stale. */
const STALE_AFTER_S = 300;

const PAGE_NOTICE = "<!--page-notice-->";
const AGO = /<span class="ago">\([^)]*\)<\/span>/;

// Accessibility icon from the Ontario Design System (Apache-2.0).
const ACCESS_PICTO = `<svg viewBox="0 0 24 24"><path fill="#fff" d="m18.4 11.2-4.1.2 2.3-2.6c.2-.3.3-.8.2-1.3-.1-.3-.2-.6-.5-.8l-5.4-3.2c-.4-.3-1-.2-1.4.1L6.8 6.1c-.5.5-.6 1.2-.1 1.7.4.5 1.2.5 1.7.1l2-1.8 1.9 1.1-4.2 4.3c-.1.1-.1.2-.2.2-.5.2-1 .4-1.4.7L8 13.9c.5-.2 1-.4 1.5-.4 1.9 0 3.5 1.6 3.5 3.5 0 .6-.1 1.1-.4 1.5l1.5 1.5a5.29 5.29 0 0 0 .9-3c0-1.2-.4-2.4-1.1-3.3l3.3-.3-.2 4.8c-.1.7.4 1.2 1.1 1.3h.1c.6 0 1.1-.5 1.2-1.1l.2-5.9c0-.3-.1-.7-.3-.9-.3-.3-.6-.4-.9-.4zM18 5.5a2 2 0 0 0 2-2 2 2 0 0 0-2-2 2 2 0 0 0-2 2 2 2 0 0 0 2 2zm-5.5 16.1a5.29 5.29 0 0 1-3 .9C6.5 22.5 4 20 4 17a5.29 5.29 0 0 1 .9-3l1.5 1.5c-.2.5-.4 1-.4 1.5 0 1.9 1.6 3.5 3.5 3.5.6 0 1.1-.1 1.5-.4l1.5 1.5z"/></svg>`;
// AIGA/DOT "Elevator" symbol sign (public domain), via Wikimedia Commons.
const ELEVATOR_PICTO = `<svg viewBox="0 0 578 579" class="elev"><g transform="translate(-71.511642,-217.15952)"><g ><rect ry="36.481171" y="439.95685" x="212.78404" height="297.49875" width="299.18427" style="opacity:1;fill:#fff;fill-opacity:1;stroke:none;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><rect ry="0" y="481.6741" x="254.92267" height="214.90701" width="216.17117" style="opacity:1;fill:#0072CE;fill-opacity:1;stroke:none;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /></g><g ><path transform="matrix(0.7846,0,0,0.6619453,188.9583,244.23362)" d="M 208.53936,113.37186 A 22.326078,26.754066 0 1 1 174.50021,142.90656" style="opacity:1;fill:#fff;fill-opacity:1;stroke:#fff;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><path transform="matrix(0.8327303,0,0,0.6840878,124.34249,315.60749)" d="M 216.23704,120.80847 A 24.01902,27.39011 0 1 1 174.07563,124.13556" style="opacity:1;fill:#fff;fill-opacity:1;stroke:#fff;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><path transform="matrix(0.6881213,0,0,0.557277,152.46715,190.5677)" d="M 173.4785,125.77371 A 24.01902,27.39011 0 0 1 216.47091,121.23835" style="opacity:1;fill:#fff;fill-opacity:1;stroke:#fff;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><rect ry="8.317997" transform="matrix(0.6373949,-0.7705373,0.7674411,0.6411195,0,0)" y="374.90018" x="-114.34281" height="34.652412" width="99.277641" style="opacity:1;fill:#fff;fill-opacity:1;stroke:#fff;stroke-width:1.59614193;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><rect ry="9.8207321" transform="matrix(-0.6419541,-0.7667431,0.7698433,-0.6382329,0,0)" y="31.089006" x="-483.82874" height="34.815559" width="102.2452" style="opacity:1;fill:#fff;fill-opacity:1;stroke:#fff;stroke-width:1.59614193;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><path transform="matrix(0.7290548,0,0,0.6627706,90.146547,244.19724)" d="M 218.87387,143.61918 A 24.01902,27.39011 0 1 1 183.78477,111.84168" style="opacity:1;fill:#fff;fill-opacity:1;stroke:#fff;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><rect ry="9.4316044" transform="matrix(3.1500514e-3,-0.999995,0.9999515,9.8528759e-3,0,0)" y="268.87262" x="-413.78915" height="39.519062" width="125.00758" style="opacity:1;fill:#fff;fill-opacity:1;stroke:#fff;stroke-width:1.9489578;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /></g><g transform="matrix(-0.9999956,-2.9474863e-3,2.9474863e-3,-0.9999956,724.39415,677.89352)" style="stroke:#fff;stroke-opacity:1"><path transform="matrix(0.7846,0,0,0.6619453,188.9583,244.23362)" d="M 208.53936,113.37186 A 22.326078,26.754066 0 1 1 174.50021,142.90656" style="opacity:1;fill:#fff;fill-opacity:1;stroke:#fff;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><path transform="matrix(0.8327303,0,0,0.6840878,124.34249,315.60749)" d="M 216.23704,120.80847 A 24.01902,27.39011 0 1 1 174.07563,124.13556" style="opacity:1;fill:#fff;fill-opacity:1;stroke:#fff;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><path transform="matrix(0.6881213,0,0,0.557277,152.46715,190.5677)" d="M 173.4785,125.77371 A 24.01902,27.39011 0 0 1 216.47091,121.23835" style="opacity:1;fill:#fff;fill-opacity:1;stroke:#fff;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><rect ry="8.317997" transform="matrix(0.6373949,-0.7705373,0.7674411,0.6411195,0,0)" y="374.90018" x="-114.34281" height="34.652412" width="99.277641" style="opacity:1;fill:#fff;fill-opacity:1;stroke:#fff;stroke-width:1.59614193;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><rect ry="9.8207321" transform="matrix(-0.6419541,-0.7667431,0.7698433,-0.6382329,0,0)" y="31.089006" x="-483.82874" height="34.815559" width="102.2452" style="opacity:1;fill:#fff;fill-opacity:1;stroke:#fff;stroke-width:1.59614193;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><path transform="matrix(0.7290548,0,0,0.6627706,90.146547,244.19724)" d="M 218.87387,143.61918 A 24.01902,27.39011 0 1 1 183.78477,111.84168" style="opacity:1;fill:#fff;fill-opacity:1;stroke:#fff;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><rect ry="9.4316044" transform="matrix(3.1500514e-3,-0.999995,0.9999515,9.8528759e-3,0,0)" y="268.87262" x="-413.78915" height="39.519062" width="125.00758" style="opacity:1;fill:#fff;fill-opacity:1;stroke:#fff;stroke-width:1.9489578;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /></g><g ><path transform="matrix(1.0819611,0,0,1.0793614,34.221343,175.85014)" d="M 236.4626,311.29749 A 12.852283,13.273668 0 1 1 236.42262,311.32163 L 242.92921,322.76859 z" style="opacity:1;fill:#fff;fill-opacity:1;stroke:none;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><rect ry="8.4277267" y="542.35376" x="265.45734" height="69.950119" width="62.78656" style="opacity:1;fill:#fff;fill-opacity:1;stroke:none;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><rect ry="9.0598059" y="601.34778" x="277.25613" height="89.755287" width="18.119612" style="opacity:1;fill:#fff;fill-opacity:1;stroke:none;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><rect ry="9.0598059" y="601.5332" x="298.42447" height="89.755287" width="18.119612" style="opacity:1;fill:#fff;fill-opacity:1;stroke:none;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /></g><g ><path transform="matrix(1.0819611,0,0,1.0793614,100.26767,175.82486)" d="M 236.4626,311.29749 A 12.852283,13.273668 0 1 1 236.42262,311.32163 L 242.92921,322.76859 z" style="opacity:1;fill:#fff;fill-opacity:1;stroke:none;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><rect ry="8.4277267" y="542.32843" x="331.71396" height="69.950119" width="62.78656" style="opacity:1;fill:#fff;fill-opacity:1;stroke:none;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><rect ry="9.0598059" y="601.5332" x="343.0914" height="89.755287" width="18.119612" style="opacity:1;fill:#fff;fill-opacity:1;stroke:none;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><rect ry="9.0598059" y="601.5332" x="364.16074" height="89.755287" width="18.119612" style="opacity:1;fill:#fff;fill-opacity:1;stroke:none;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /></g><g ><path transform="matrix(1.0819611,0,0,1.0793614,166.42532,175.82486)" d="M 236.4626,311.29749 A 12.852283,13.273668 0 1 1 236.42262,311.32163 L 242.92921,322.76859 z" style="opacity:1;fill:#fff;fill-opacity:1;stroke:none;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><rect ry="8.4277267" y="542.32843" x="397.45023" height="69.950119" width="62.78656" style="opacity:1;fill:#fff;fill-opacity:1;stroke:none;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><rect ry="9.0598059" y="601.11182" x="409.24908" height="89.755287" width="18.119612" style="opacity:1;fill:#fff;fill-opacity:1;stroke:none;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /><rect ry="9.0598059" y="601.5332" x="430.31836" height="89.755287" width="18.119612" style="opacity:1;fill:#fff;fill-opacity:1;stroke:none;stroke-width:1.60000002;stroke-linecap:square;stroke-linejoin:round;stroke-miterlimit:4;stroke-dasharray:none;stroke-opacity:1" /></g></g></svg>`;

export function renderPage(d: PageData): string {
	const since =
		d.firstPoll === null
			? "Checked every minute."
			: `Checked every minute since ${formatDate(d.firstPoll)}.`;
	const elevators = d.open.filter((o) => o.device_type === "Elevator");
	const others = d.open.filter((o) => o.device_type !== "Elevator");
	return `<!doctype html>
<html lang="en-CA">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>TTC elevator and escalator outages (unofficial)</title>
<meta name="description" content="An unofficial record of TTC elevator and escalator outages, checked every minute.">
<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#121416" media="(prefers-color-scheme: dark)">
<link rel="preload" href="/fonts/overpass-latin.woff2" as="font" type="font/woff2" crossorigin>
<style>${CSS}${HISTORY_CSS}</style>
</head>
<body>
<div class="wrap">
<p class="unofficial">Unofficial record. Not affiliated with the TTC.</p>
<header class="band">
<span class="picto" aria-hidden="true">${ACCESS_PICTO}</span>
<span class="picto" aria-hidden="true">${ELEVATOR_PICTO}</span>
<div class="text"><h1>TTC elevator and escalator outages</h1><p>${since}</p></div>
</header>
${lastReading(d)}${PAGE_NOTICE}
${renderElevatorHistory(d)}
${openSection("elevators", "Elevators out of service", elevators, d, "No elevators are listed as out of service.")}
${openSection("escalators", "Escalators out of service", others, d, "No escalators are listed as out of service.", true)}
${backSection(d)}
<h2 id="notes">Notes</h2>
<ul class="plain">
<li>Line numbers show the line a device serves, from the alert text or the station.</li>
<li>Start dates before ${d.firstPoll === null ? "this record began" : formatDate(d.firstPoll)} are the TTC's own.</li>
<li>Times are Toronto time and accurate to about a minute.</li>
<li>"Times uncertain" means the record had a gap of more than five minutes while the outage was open.</li>
</ul>
<h2 id="data">Data</h2>
<ul class="plain">
<li><a href="/api/outages/open">/api/outages/open</a>: out of service now</li>
<li><a href="/api/outages/recent">/api/outages/recent</a>: open now or ended in the last 7 days</li>
<li><a href="/api/status">/api/status</a>: collector status</li>
</ul>
<p class="foot">Source: the <a href="https://gtfsrt.ttc.ca/">TTC GTFS-RT accessibility feed</a>. Page updated ${formatClock(d.now)}.</p>
</div>
</body>
</html>`;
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
			`<p class="stale">This page hasn't updated since ${formatDateTime(renderedAt)}, so it may be out of date.</p>`,
		);
	}
	return out;
}

function lastReading(d: PageData): string {
	const last = d.lastHealthyPoll;
	if (last === null) return `<p class="meta">No readings yet.</p>`;
	const stale =
		d.now - last > STALE_AFTER_S
			? `<p class="stale">No reading since ${formatDateTime(last)}, so this may be out of date.</p>`
			: "";
	return `<p class="meta">Last reading ${formatClock(last)} <span class="ago">(${formatAgo(d.now - last)})</span>.</p>${stale}`;
}

function openSection(
	id: string,
	title: string,
	rows: OutageRecord[],
	d: PageData,
	empty: string,
	collapsed = false,
): string {
	const heading = `<h2 id="${id}">${title} <span class="count">${rows.length}</span></h2>`;
	if (rows.length === 0) return `${heading}\n<p>${empty}</p>`;
	const items = [...rows]
		.sort((a, b) => startOf(a) - startOf(b))
		.map((o) => {
			const wording = describeAlert(o.header, o.station);
			const details = [
				`out ${formatDuration(d.now - startOf(o))}`,
				o.reported_end !== null ? `TTC expects it back ${formatShortDate(o.reported_end)}` : "",
				o.uncertain ? "times uncertain" : "",
			]
				.filter(Boolean)
				.join(", ");
			// Maintenance is the usual reason, so only other reasons are shown.
			const reason =
				wording.reason && wording.reason !== "Maintenance"
					? ` <span class="reason">(${esc(wording.reason.toLowerCase())})</span>`
					: "";
			return `<li class="row" id="r${o.id}">${bullets(o)}<div>${name(o)}<span class="where">${esc(wording.where)}${reason}</span></div><div class="when">Since ${formatDateTime(startOf(o))}<small>${capitalize(details)}</small></div></li>`;
		})
		.join("\n");
	return section(heading, `<ul class="list">\n${items}\n</ul>`, collapsed);
}

function backSection(d: PageData): string {
	const heading = `<h2 id="back">Back in service, last 7 days <span class="count">${d.closedThisWeek.length}</span></h2>`;
	if (d.closedThisWeek.length === 0) return `${heading}\n<p>None yet.</p>`;
	const items = d.closedThisWeek
		.map((o) => {
			const end = o.observed_end ?? d.now;
			return `<li class="row" id="r${o.id}">${bullets(o)}<div>${name(o)}</div><div class="when">Back ${formatDateTime(end)}<small>Lasted ${formatDuration(end - startOf(o))}${o.uncertain ? ", times uncertain" : ""}</small></div></li>`;
		})
		.join("\n");
	return section(heading, `<ul class="list">\n${items}\n</ul>`, true);
}

/** A section whose list can start folded; the heading stays visible with its count. */
function section(heading: string, body: string, collapsed: boolean): string {
	return collapsed
		? `<details class="fold"><summary>${heading}</summary>\n${body}\n</details>`
		: `${heading}\n${body}`;
}

function name(o: OutageRecord): string {
	const device =
		o.device_type && o.device_code
			? `${esc(o.device_type)} ${esc(o.device_code)}`
			: "Device not named";
	return `<span class="st">${esc(o.station ?? "Unknown station")}</span><span class="dev">${device}</span>`;
}

function bullets(o: OutageRecord): string {
	return lineBullets(o.header, o.station);
}

function startOf(o: OutageRecord): number {
	return o.reported_start ?? o.observed_start;
}

function capitalize(text: string): string {
	return text.charAt(0).toUpperCase() + text.slice(1);
}

const CSS = `
@font-face{font-family:"Overpass";src:url(/fonts/overpass-latin.woff2) format("woff2");font-weight:100 900;font-display:swap;unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
@font-face{font-family:"Overpass";src:url(/fonts/overpass-latin-ext.woff2) format("woff2");font-weight:100 900;font-display:swap;unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF}
:root{color-scheme:light dark;--blue:#0072CE;--bg:#fff;--ink:#111;--soft:#555;--rule:#ddd;--link:#0050A0;--stale-bg:#fff1b8;--stale-ink:#111;--track:#fafafa;--grid:#d4d4d4;--unrec:#ececec;--hatch:#111}
@media (prefers-color-scheme:dark){:root{--bg:#121416;--ink:#eceef0;--soft:#a7aeb5;--rule:#30353a;--link:#8cc4ff;--stale-bg:#4a3f12;--stale-ink:#fff3c4;--track:#1b1e21;--grid:#353a3f;--unrec:#25292d;--hatch:#eceef0}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 "Overpass",system-ui,sans-serif}
.wrap{max-width:56rem;margin:0 auto;padding:0 1rem 2rem}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.unofficial{margin:0;padding:.75rem 0;font-size:.85rem;color:var(--soft)}
.band{display:flex;align-items:center;gap:1rem;background:var(--blue);color:#fff;border-radius:6px;padding:1.1rem 1.25rem}
.picto{display:grid;place-items:center;flex:none;width:60px;height:60px;border:3px solid #fff;border-radius:8px}
.picto svg{width:40px;height:40px}
.picto svg.elev{width:56px;height:56px}
.band h1{margin:0;font-size:clamp(1.45rem,1.05rem + 1.6vw,2rem);line-height:1.08;font-weight:800;text-wrap:balance}
.band p{margin:.3rem 0 0;font-size:.95rem}
.meta{margin:.75rem 0 0;font-size:.875rem;color:var(--soft)}
.stale{margin:.75rem 0 0;padding:.45rem .7rem;background:var(--stale-bg);color:var(--stale-ink)}
h2{display:flex;align-items:center;gap:.5rem;margin:2.25rem 0 .5rem;font-size:1.25rem;font-weight:800}
.count{padding:.12rem .55rem 0;border-radius:999px;background:var(--ink);color:var(--bg);font-size:.8rem;font-weight:700}
.list{list-style:none;margin:0;padding:0;border-top:1px solid var(--ink)}
.row{display:grid;grid-template-columns:4rem minmax(0,1fr) 14.5rem;gap:.75rem;padding:.75rem 0;border-bottom:1px solid var(--rule)}
.lines{display:flex;flex-wrap:wrap;gap:4px;align-content:start}
.bullet{display:inline-grid;place-items:center;width:24px;height:24px;padding-top:2px;border-radius:50%;font-size:.85rem;font-weight:800;line-height:1}
.l1{background:#F8C300;color:#111}.l2{background:#008837;color:#fff}.l4{background:#A21A68;color:#fff}.l5{background:#F68D2E;color:#111}.l6{background:#959595;color:#111}
.st{font-weight:800}
.dev{margin-left:.4rem;color:var(--soft);white-space:nowrap}
.where{display:block}
.reason{color:var(--soft)}
.when{font-variant-numeric:tabular-nums}
.when small{display:block;color:var(--soft);font-size:.8rem}
p,ul{margin:0 0 .75rem}
.plain{padding-left:1.1rem}
.fold summary{display:flex;align-items:center;gap:.5rem;cursor:pointer;list-style:none}
.fold summary::-webkit-details-marker{display:none}
.fold summary::before{content:"";flex:none;width:8px;height:8px;margin:2.25rem 0 .5rem;border-right:2.5px solid var(--ink);border-bottom:2.5px solid var(--ink);transform:rotate(-45deg)}
.fold[open] summary::before{transform:rotate(45deg)}
.fold summary h2{margin-left:.15rem}
.fold summary:hover h2{text-decoration:underline;text-underline-offset:.2em}
.foot{margin-top:2rem;padding-top:1rem;border-top:1px solid var(--rule);font-size:.875rem;color:var(--soft)}
a{color:var(--link)}
:focus-visible{outline:3px solid var(--blue);outline-offset:2px}
@media (max-width:640px){
.band{flex-wrap:wrap;gap:.6rem;padding:1rem}
.picto{width:46px;height:46px;border-width:2.5px}
.picto svg{width:30px;height:30px}
.picto svg.elev{width:42px;height:42px}
.band .text{flex-basis:100%}
.row{grid-template-columns:3.4rem minmax(0,1fr);gap:.25rem .6rem}
.when{grid-column:2}
}
`;
