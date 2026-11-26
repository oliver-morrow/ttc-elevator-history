import {
	escapeHtml as esc,
	formatDateTime,
	formatDay,
	formatDuration,
	torontoMidnight,
} from "./describe.ts";
import { mergeOutages, outageLength, outageStart, startFromTtc } from "./durations.ts";
import { lineBullets } from "./lines.ts";
import type { OutageRecord, PageData } from "./page-data.ts";

const DAY = 86_400;
const DAYS = 7;

/** An outage whose TTC start is this much earlier than our first sighting began before we saw it. */
const PREDATES_RECORD_S = 120;

/**
 * The record view: a 7-day timeline with one row per elevator. Every number on it
 * describes one elevator and comes from that elevator's own outages; nothing is summed
 * across elevators, because we only see elevators when they fail and have no fleet size
 * to compare a total against.
 */
export function renderElevatorHistory(
	d: Pick<PageData, "now" | "firstPoll" | "open" | "closedThisWeek">,
): string {
	const windowStart = torontoMidnight(d.now) - (DAYS - 1) * DAY;
	const windowSpan = DAYS * DAY;
	const recordStart = d.firstPoll ?? d.now;
	const outages = [...d.open, ...d.closedThisWeek].filter(
		(o) => o.device_type === "Elevator" && endOf(o, d.now) > windowStart,
	);

	const heading = `<h2 id="record">Elevator alert timeline</h2>`;
	if (outages.length === 0) {
		return `${heading}\n<p>No elevator alerts recorded in this window.</p>`;
	}

	const pct = (t: number) =>
		(
			((Math.min(Math.max(t, windowStart), windowStart + windowSpan) - windowStart) / windowSpan) *
			100
		).toFixed(2);
	const unrecorded =
		recordStart > windowStart
			? `<span class="tl-unrec" style="width:${pct(recordStart)}%"></span>`
			: "";
	const nowMark = `<span class="tl-now" style="left:${pct(d.now)}%"></span>`;

	const rows = sortDevices(groupByDevice(outages), d.now)
		.map((group) => {
			const first = group[0];
			const bars = group
				.map((o) => {
					const pre = predatesRecord(o)
						? `<span class="tl-pre" style="left:${pct(o.reported_start ?? o.observed_start)}%;width:calc(${pct(o.observed_start)}% - ${pct(o.reported_start ?? o.observed_start)}%)"></span>`
						: "";
					const bar = `<span class="tl-bar" style="left:${pct(o.observed_start)}%;width:calc(${pct(endOf(o, d.now))}% - ${pct(o.observed_start)}%)"></span>`;
					return pre + bar;
				})
				.join("");
			const facts = deviceFacts(group, d.now, d.firstPoll);
			const spoken = group.map((o) => describeOutage(o)).join(" ");
			return `<li class="tl-row"><div class="tl-name"><div class="tl-id">${lineBullets(first.header, first.station)}<span class="st">${esc(first.station ?? "Unknown")}</span> <span class="dev">${esc(first.device_code ?? "")}</span></div><span class="tl-facts">${facts}${group.some((o) => o.uncertain) ? " · gap in observations" : ""}</span></div><div class="tl-track" aria-hidden="true">${unrecorded}${bars}${nowMark}</div><p class="sr">${spoken}</p></li>`;
		})
		.join("\n");

	const axis = Array.from(
		{ length: DAYS },
		(_, i) => `<span>${formatDay(windowStart + i * DAY + DAY / 2)}</span>`,
	).join("");

	return `${heading}
<div class="tl-axis" aria-hidden="true"><span></span><div class="tl-days">${axis}</div></div>
<ul class="tl">
${rows}
</ul>
<p class="tl-key small" aria-hidden="true"><span><i class="k-bar"></i>Alert active</span><span><i class="k-pre"></i>Earlier TTC start</span><span><i class="k-unrec"></i>Not recorded yet</span><span><i class="k-now"></i>Latest reading</span></p>`;
}

/**
 * One line about one elevator's outages, for example "Out 21 h 23 min so far",
 * "Out at least 4 h 2 min", or "Out 2 times, longest 7 h 7 min". Lengths count from the
 * TTC's start date when it is earlier than the first sighting, as everywhere else.
 */
export function deviceFacts(
	group: OutageRecord[],
	now: number,
	recordStart: number | null,
): string {
	const outages = mergeOutages(group, now, recordStart);
	const longest = outages.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a));
	const length = `${longest.startKnown ? "" : "at least "}${formatDuration(longest.end - longest.start)}${longest.open ? " so far" : ""}`;
	return outages.length === 1 ? `Out ${length}` : `Out ${outages.length} times, longest ${length}`;
}

/** Elevators still out first (longest so far first), then ended ones (most recently ended first). */
function sortDevices(groups: OutageRecord[][], now: number): OutageRecord[][] {
	const open = (g: OutageRecord[]) => g.find((o) => o.observed_end === null);
	const lastEnd = (g: OutageRecord[]) => Math.max(...g.map((o) => endOf(o, now)));
	return [...groups].sort((a, b) => {
		const oa = open(a);
		const ob = open(b);
		if (oa && ob) return outageLength(ob, now) - outageLength(oa, now);
		if (oa) return -1;
		if (ob) return 1;
		return lastEnd(b) - lastEnd(a);
	});
}

function groupByDevice(outages: OutageRecord[]): OutageRecord[][] {
	const groups = new Map<string, OutageRecord[]>();
	for (const o of outages) {
		const key = `${o.station}|${o.device_code}`;
		groups.set(key, [...(groups.get(key) ?? []), o]);
	}
	return [...groups.values()].map((g) => g.sort((a, b) => a.observed_start - b.observed_start));
}

function predatesRecord(o: OutageRecord): boolean {
	return o.reported_start !== null && o.reported_start < o.observed_start - PREDATES_RECORD_S;
}

function describeOutage(o: OutageRecord): string {
	const from = `${formatDateTime(outageStart(o))}${startFromTtc(o) ? " (TTC start date)" : ""}`;
	const end = o.observed_end;
	return end === null
		? `Out since ${from}.`
		: `Out from ${from} until the alert ended at ${formatDateTime(end)} (${formatDuration(end - outageStart(o))}).`;
}

function endOf(o: OutageRecord, now: number): number {
	return o.observed_end ?? now;
}

export const HISTORY_CSS = `
.tl{list-style:none;margin:0;padding:0;border-bottom:1px solid var(--rule)}
.tl-axis,.tl-row{display:grid;grid-template-columns:15rem minmax(0,1fr);gap:.75rem;align-items:center}
.tl-axis{padding-bottom:4px;font-size:.75rem;color:var(--soft)}
.tl-days{display:grid;grid-template-columns:repeat(7,minmax(0,1fr))}
.tl-days span{padding-left:3px}
.tl-row{padding:.4rem 0;border-top:1px solid var(--rule)}
.tl-name{min-width:0}
.tl-id{display:flex;align-items:center;gap:.35rem;min-width:0;overflow:hidden;font-size:.9rem;white-space:nowrap;text-overflow:ellipsis}
.tl-id .lines{flex:none}
.tl-id .bullet{width:20px;height:20px;font-size:.72rem}
.tl-facts{display:block;margin-top:1px;font-size:.8rem;color:var(--soft)}
.tl-track{position:relative;height:18px;background-color:var(--track);background-image:linear-gradient(to right,var(--grid) 1px,transparent 1px);background-size:calc(100% / 7) 100%}
.tl-unrec{position:absolute;top:0;bottom:0;left:0;background:var(--unrec)}
.tl-bar,.tl-pre{position:absolute;top:3px;bottom:3px;min-width:2px}
.tl-bar{background:var(--ink)}
.tl-pre{background:repeating-linear-gradient(45deg,var(--hatch) 0 2px,transparent 2px 5px)}
.tl-now{position:absolute;top:-3px;bottom:-3px;width:2px;background:var(--blue)}
.tl-key{display:flex;flex-wrap:wrap;gap:.35rem 1.1rem;margin-top:.6rem}
.tl-key i{display:inline-block;width:18px;height:10px;margin-right:.35rem;vertical-align:-1px}
.k-bar{background:var(--ink)}
.k-pre{background:repeating-linear-gradient(45deg,var(--hatch) 0 2px,transparent 2px 5px);outline:1px solid var(--grid)}
.k-unrec{background:var(--unrec)}
.k-now{width:2px!important;background:var(--blue)}
@media (max-width:640px){
.tl-axis,.tl-row{grid-template-columns:minmax(0,1fr);gap:.25rem}
.tl-axis > span:first-child{display:none}
.tl-days{font-size:.68rem}
}
`;
