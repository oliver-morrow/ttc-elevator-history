/**
 * The weekly summary: what happened to elevators over seven Toronto calendar days.
 *
 * Every figure is a count of outages or the length of an outage. None is a share or a
 * rate: the archive only sees an elevator when it has an alert, so there is no fleet size
 * to divide by, and no combined downtime that could be read as one.
 */
import {
	escapeHtml as esc,
	formatClock,
	formatCount,
	formatDate,
	formatDateTime,
	formatDay,
	formatDayMonth,
} from "./describe.ts";
import { mergeOutages, type Outage } from "./durations.ts";
import { incidentPath, stationPath } from "./layout.ts";
import { lineBullets } from "./lines.ts";
import type { OutageRecord } from "./page-data.ts";

const DAY = 86_400;

/** A TTC start this much earlier than the first sighting is drawn hatched on the timeline. */
const PREDATES_RECORD_S = 120;

/** The reason the TTC gave, from its wording. */
export type Cause = "breakdown" | "maintenance" | "other";

export function causeOf(header: string): Cause {
	if (/technical problem/i.test(header)) return "breakdown";
	if (/while we perform (?:maintenance|an inspection)/i.test(header)) return "maintenance";
	return "other";
}

export interface WeekOutage extends Outage<OutageRecord> {
	station: string;
	device: string;
	cause: Cause;
	/** Began before the week did. */
	before: boolean;
	/** Still out when the week ended. */
	after: boolean;
	/** From its start to its end, or to the end of the week if it was still out. */
	length: number;
}

export interface Together {
	station: string;
	/** The most elevators out at the same time. */
	count: number;
	devices: string[];
	/** How long that many were out at once during the week. */
	length: number;
}

export interface WeekSummary {
	start: number;
	end: number;
	/** Every outage that overlapped the week, oldest first. */
	outages: WeekOutage[];
	elevators: number;
	stations: number;
	causes: Record<Cause, number>;
	/** The median length of the outages that ended during the week. Null for fewer than 3. */
	median: number | null;
	ended: number;
	longest: WeekOutage | null;
	stillOut: WeekOutage[];
	/** One list per elevator that went out more than once. */
	repeats: WeekOutage[][];
	together: Together[];
}

/**
 * Joins each elevator's alerts into outages the same way station pages do, then keeps the
 * outages that overlap [start, end). `now` is the latest reading, where open alerts end.
 */
export function summarizeWeek(
	records: OutageRecord[],
	start: number,
	end: number,
	now: number,
	recordStart: number | null,
): WeekSummary {
	const groups = new Map<string, OutageRecord[]>();
	for (const r of records) {
		if (r.station === null || r.device_type !== "Elevator") continue;
		const key = `${r.station}|${r.device_code ?? ""}`;
		groups.set(key, [...(groups.get(key) ?? []), r]);
	}
	const outages: WeekOutage[] = [];
	for (const group of groups.values())
		for (const o of mergeOutages(group, now, recordStart)) {
			if (o.end <= start || o.start >= end) continue;
			const causes = o.records.map((r) => causeOf(r.header));
			outages.push({
				...o,
				station: group[0].station!,
				device: group[0].device_code ?? "",
				cause: causes.includes("breakdown")
					? "breakdown"
					: causes.includes("maintenance")
						? "maintenance"
						: "other",
				before: o.start < start,
				after: o.end > end,
				length: Math.min(o.end, end) - o.start,
			});
		}
	outages.sort((a, b) => a.start - b.start || a.station.localeCompare(b.station));

	const lengths = outages
		.filter((o) => !o.after)
		.map((o) => o.length)
		.sort((a, b) => a - b);
	const mid = Math.floor(lengths.length / 2);
	const byDevice = new Map<string, WeekOutage[]>();
	for (const o of outages) {
		const key = deviceKey(o);
		byDevice.set(key, [...(byDevice.get(key) ?? []), o]);
	}
	return {
		start,
		end,
		outages,
		elevators: byDevice.size,
		stations: new Set(outages.map((o) => o.station)).size,
		causes: {
			breakdown: outages.filter((o) => o.cause === "breakdown").length,
			maintenance: outages.filter((o) => o.cause === "maintenance").length,
			other: outages.filter((o) => o.cause === "other").length,
		},
		median:
			lengths.length < 3
				? null
				: lengths.length % 2
					? lengths[mid]
					: (lengths[mid - 1] + lengths[mid]) / 2,
		ended: lengths.length,
		longest: outages.reduce<WeekOutage | null>(
			(a, b) => (a === null || b.length > a.length ? b : a),
			null,
		),
		stillOut: outages.filter((o) => o.after),
		repeats: [...byDevice.values()]
			.filter((g) => g.length > 1)
			.sort((a, b) => b.length - a.length || name(a[0]).localeCompare(name(b[0]))),
		together: together(outages, start, end),
	};
}

function deviceKey(o: WeekOutage) {
	return `${o.station}|${o.device}`;
}

/** "Caledonia ELV02-B", or "Bathurst elevator" when the TTC gave no code. */
function name(o: WeekOutage) {
	return o.device ? `${o.station} ${o.device}` : `${o.station} elevator`;
}

/**
 * Stations where two or more elevators were out at once, the most at once first. Only time
 * inside [start, end) counts, so outages carried in from the week before don't add to it.
 */
function together(outages: WeekOutage[], start: number, end: number): Together[] {
	const byStation = new Map<string, WeekOutage[]>();
	for (const o of outages) byStation.set(o.station, [...(byStation.get(o.station) ?? []), o]);
	const begins = (o: WeekOutage) => Math.max(o.start, start);
	const ends = (o: WeekOutage) => Math.min(o.end, end);
	const found: Together[] = [];
	for (const [station, list] of byStation) {
		if (new Set(list.map((o) => o.device)).size < 2) continue;
		const times = [...new Set(list.flatMap((o) => [begins(o), ends(o)]))].sort((a, b) => a - b);
		let best: Together = { station, count: 1, devices: [], length: 0 };
		for (let i = 0; i < times.length - 1; i++) {
			const [from, to] = [times[i], times[i + 1]];
			const out = new Set(
				list.filter((o) => begins(o) <= from && ends(o) >= to).map((o) => o.device),
			);
			if (out.size < 2 || out.size < best.count) continue;
			if (out.size > best.count) best = { station, count: out.size, devices: [], length: 0 };
			best.length += to - from;
			best.devices = [...new Set([...best.devices, ...out])].sort();
		}
		if (best.count > 1) found.push(best);
	}
	return found.sort((a, b) => b.count - a.count || b.length - a.length);
}

/** "42 min", "39 h 47 min", "2 days 6 h". Longer than the site's usual "2 days", for figures. */
export function weekDuration(seconds: number): string {
	const minutes = Math.max(0, Math.round(seconds / 60));
	if (minutes < 60) return `${minutes} min`;
	const hours = Math.floor(minutes / 60);
	if (hours < 48) return `${hours} h ${minutes % 60} min`;
	const days = Math.floor(minutes / 1440);
	const rest = Math.round((minutes % 1440) / 60);
	return rest === 24 ? `${days + 1} days` : `${days} days${rest ? ` ${rest} h` : ""}`;
}

/** "24 to 30 November 2026", "27 November to 3 December 2026". `end` is exclusive. */
export function weekRange(start: number, end: number): string {
	const [d1, m1, y1] = formatDate(start).split(" ");
	const [d2, m2, y2] = formatDate(end - 1).split(" ");
	if (y1 !== y2) return `${formatDate(start)} to ${formatDate(end - 1)}`;
	return m1 === m2 ? `${d1} to ${d2} ${m2} ${y2}` : `${d1} ${m1} to ${d2} ${m2} ${y2}`;
}

const plural = (n: number, one: string, many = one + "s") =>
	`${formatCount(n)} ${n === 1 ? one : many}`;

/** "A, B and C". */
function andList(items: string[]) {
	return items.length < 2
		? (items[0] ?? "")
		: `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

const CAUSE: Record<Cause, string> = {
	breakdown: "breakdown",
	maintenance: "maintenance",
	other: "other reason",
};

export interface WeekPage {
	summary: WeekSummary;
	/** The same counts for the week before, when the archive covered all of it. */
	previous: WeekSummary | null;
	healthy: number;
	gaps: { previous_at: number; resumed_at: number }[];
	firstDay: string;
	through: string;
}

/** The page body: figures, notes, the timeline and the method. */
export function renderWeek(p: WeekPage): string {
	const s = p.summary;
	if (s.outages.length === 0) return `<p>No elevator alerts recorded this week.</p>${method(p)}`;
	return `${figures(s, p.previous)}${standouts(s)}${timeline(p)}${method(p)}`;
}

function figures(s: WeekSummary, previous: WeekSummary | null) {
	const before = (n: number) => (previous ? ` ${formatCount(n)} the week before.` : "");
	const { breakdown, maintenance, other } = s.causes;
	const rest = [
		maintenance ? `${formatCount(maintenance)} were for maintenance` : "",
		other ? `${formatCount(other)} for other reasons` : "",
	].filter(Boolean);
	const items: [string, string, string][] = [
		[
			s.outages.length === 1 ? "Elevator outage" : "Elevator outages",
			formatCount(s.outages.length),
			`On ${plural(s.elevators, "elevator")} at ${plural(s.stations, "station")}.${before(previous?.outages.length ?? 0)}`,
		],
		[
			breakdown === 1 ? "Breakdown" : "Breakdowns",
			formatCount(breakdown),
			`Outages the TTC said were due to a technical problem.${rest.length ? ` ${andList(rest)}.` : ""}${before(previous?.causes.breakdown ?? 0)}`,
		],
	];
	if (s.median !== null)
		items.push([
			"Median length",
			weekDuration(s.median),
			`Of the ${formatCount(s.ended)} outages that ended this week.`,
		]);
	const l = s.longest!;
	items.push([
		"Longest outage",
		`${l.startKnown ? "" : "At least "}${weekDuration(l.length)}`,
		`<a class="dn" href="${incidentPath(l.records.at(-1)!.id)}">${esc(name(l))}</a>, ${CAUSE[l.cause]}, ${formatDayMonth(l.start)} to ${l.after ? "the end of the week, and still out" : formatDayMonth(l.end)}.`,
	]);
	return `<dl class="figures">${items
		.map(
			([label, value, note]) =>
				`<div><dt>${label}</dt><dd class="fig">${value}</dd><dd class="note">${note}</dd></div>`,
		)
		.join("")}</dl>`;
}

function standouts(s: WeekSummary) {
	const link = (o: WeekOutage) =>
		`<a class="dn" href="${incidentPath(o.records.at(-1)!.id)}">${esc(name(o))}</a>`;
	const items = [
		...s.together.map(
			(t) =>
				`${esc(t.station)} had ${t.count} elevators out at the same time, for ${weekDuration(t.length)}${t.devices.length > t.count ? " in all" : ""}: ${andList(t.devices.map((d) => `<span class="dn">${esc(d)}</span>`))}.`,
		),
		s.stillOut.length
			? `${plural(s.stillOut.length, "elevator was", "elevators were")} still out when the week ended: ${andList(s.stillOut.map(link))}.`
			: "",
		s.repeats.length === 1
			? `${link(s.repeats[0][0])} went out ${s.repeats[0].length} times.`
			: s.repeats.length
				? `${formatCount(s.repeats.length)} elevators went out more than once: ${andList(s.repeats.map((g) => `${link(g[0])} (${g.length} times)`))}.`
				: "",
	].filter(Boolean);
	return items.length
		? `<h2 id="notes">Notes</h2><ul class="plain">${items.map((i) => `<li>${i}</li>`).join("")}</ul>`
		: "";
}

function timeline(p: WeekPage) {
	const s = p.summary;
	const span = s.end - s.start;
	const pct = (t: number) =>
		(((Math.min(Math.max(t, s.start), s.end) - s.start) / span) * 100).toFixed(2);
	const groups = new Map<string, WeekOutage[]>();
	for (const o of s.outages) groups.set(deviceKey(o), [...(groups.get(deviceKey(o)) ?? []), o]);
	const timeOut = (g: WeekOutage[]) =>
		g.reduce((n, o) => n + Math.min(o.end, s.end) - Math.max(o.start, s.start), 0);
	const rows = [...groups.values()]
		.sort((a, b) => timeOut(b) - timeOut(a) || name(a[0]).localeCompare(name(b[0])))
		.map((g) => {
			const first = g[0];
			const bars = g
				.map((o) => {
					const seen = Math.min(...o.records.map((r) => r.observed_start));
					const pre =
						seen - o.start > PREDATES_RECORD_S
							? `<span class="tl-pre" style="left:${pct(o.start)}%;width:calc(${pct(seen)}% - ${pct(o.start)}%)"></span>`
							: "";
					return `${pre}<span class="tl-bar${o.cause === "breakdown" ? " tl-break" : ""}" style="left:${pct(seen)}%;width:calc(${pct(o.end)}% - ${pct(seen)}%)"></span>`;
				})
				.join("");
			const spoken = g
				.map(
					(o) =>
						`${CAUSE[o.cause][0].toUpperCase()}${CAUSE[o.cause].slice(1)}, out from ${formatDateTime(o.start)} ${o.after ? "and still out when the week ended" : `until the alert ended at ${formatDateTime(o.end)}`}.`,
				)
				.join(" ");
			const href = `${stationPath(first.station)}?from=${p.firstDay}&amp;to=${p.through}`;
			return `<li class="tl-row"><div class="tl-name"><div class="tl-id">${lineBullets(first.records[0].header, first.station)}<a class="st" href="${esc(href)}">${esc(first.station)}</a> <span class="dev">${esc(first.device)}</span></div><span class="tl-facts">${facts(g)}</span></div><div class="tl-track" aria-hidden="true">${bars}</div><p class="sr">${spoken}</p></li>`;
		})
		.join("");
	const axis = Array.from(
		{ length: 7 },
		(_, i) => `<span>${formatDay(s.start + i * DAY + DAY / 2)}</span>`,
	).join("");
	// The key lists the hatching only when some of it falls inside the week.
	const hatched = s.outages.some((o) => {
		const seen = Math.min(...o.records.map((r) => r.observed_start));
		return seen - o.start > PREDATES_RECORD_S && seen > s.start;
	});
	return `<h2 id="timeline">Outages by elevator</h2>
<p class="meta">One row per elevator, most time out first.</p>
<div class="tl-axis" aria-hidden="true"><span></span><div class="tl-days">${axis}</div></div>
<ul class="tl">${rows}</ul>
<p class="tl-key small" aria-hidden="true"><span><i class="k-bar"></i>Maintenance or other reason</span><span><i class="k-break"></i>Breakdown</span>${hatched ? '<span><i class="k-pre"></i>Earlier TTC start</span>' : ""}</p>`;
}

/** "Out 39 h 47 min, breakdown" or "Out 2 times, longest 3 h 47 min, maintenance". */
function facts(g: WeekOutage[]) {
	const longest = g.reduce((a, b) => (b.length > a.length ? b : a));
	const length = `${longest.startKnown ? "" : "at least "}${weekDuration(longest.length)}`;
	const causes = (["breakdown", "maintenance", "other"] as const)
		.map((c) => [c, g.filter((o) => o.cause === c).length] as const)
		.filter(([, n]) => n > 0);
	return [
		g.length === 1 ? `Out ${length}` : `Out ${g.length} times, longest ${length}`,
		causes.length === 1
			? CAUSE[causes[0][0]]
			: causes.map(([c, n]) => `${n} ${CAUSE[c]}`).join(", "),
		g[0].before ? `started ${formatDayMonth(g[0].start)}` : "",
		g.at(-1)!.after ? "still out when the week ended" : "",
		g.some((o) => o.records.some((r) => r.uncertain)) ? "gap in readings" : "",
	]
		.filter(Boolean)
		.join(", ");
}

function method(p: WeekPage) {
	const s = p.summary;
	const expected = (s.end - s.start) / 60;
	const share = ((p.healthy / expected) * 100).toFixed(1);
	const gaps = p.gaps.length
		? ` ${p.gaps.length === 1 ? "One gap" : `${p.gaps.length} gaps`} of more than 5 minutes: ${andList(p.gaps.map((g) => `${formatDateTime(g.previous_at)} to ${formatDay(g.previous_at) === formatDay(g.resumed_at) ? formatClock(g.resumed_at) : formatDateTime(g.resumed_at)}`))}.`
		: "";
	const carried = s.outages.filter((o) => o.before).length;
	return `<h2 id="method">Method</h2><ul class="plain">
<li>The archive checked the TTC's feed ${formatCount(p.healthy)} of ${formatCount(expected)} scheduled times (${share}%).${gaps}</li>
<li>An outage runs from the first reading that showed the TTC's alert to the first reading without it. These are the times the alerts appeared and disappeared, not when an elevator broke or was fixed.</li>
<li>Alerts for the same elevator less than 5 minutes apart count as one outage.</li>
<li>A breakdown is an outage whose alert says it was due to a technical problem. Maintenance alerts say the TTC is performing maintenance or an inspection.</li>
<li>Outages that began before ${formatDayMonth(s.start)} or were still going after ${formatDayMonth(s.end - 1)} are included at their full length.${carried ? ` This week, ${plural(carried, "outage")} began earlier.` : ""} The median length only uses outages that ended this week.</li>
<li>Escalators are not counted.</li>
</ul>`;
}

/** "45 elevator outages at 29 stations, 24 to 30 November 2026. 10 were breakdowns. ..." */
export function weeklyDescription(s: WeekSummary): string {
	const range = weekRange(s.start, s.end);
	if (s.outages.length === 0) return `No elevator alerts recorded, ${range}.`;
	const median = s.median === null ? "" : ` Median length ${weekDuration(s.median)}.`;
	const n = s.causes.breakdown;
	const breakdowns =
		n === 0
			? "None were breakdowns"
			: n === 1
				? "1 was a breakdown"
				: `${formatCount(n)} were breakdowns`;
	return `${plural(s.outages.length, "elevator outage")} at ${plural(s.stations, "station")}, ${range}. ${breakdowns}.${median}`;
}
