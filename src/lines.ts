import table from "../data/station-lines.json";

const STATION_LINES: Record<string, number[]> = table.stations;
const LINE_MENTION = /\bLine (\d)\b/g;

/**
 * The subway lines a device serves. An alert that names a line ("Line 1 southbound
 * platform") is the most precise answer for that device; otherwise fall back to every
 * line at the station. Unknown stations get no lines rather than a guess.
 */
export function linesFor(header: string, station: string | null): number[] {
	const mentioned = [...new Set([...header.matchAll(LINE_MENTION)].map((m) => Number(m[1])))];
	if (mentioned.length > 0) return mentioned.sort((a, b) => a - b);
	return station ? (STATION_LINES[station] ?? []) : [];
}

/** Line bullets for a device: a coloured circle per line, with "Line" for screen readers. */
export function lineBullets(header: string, station: string | null): string {
	return `<div class="lines">${linesFor(header, station)
		.map((n) => `<span class="bullet l${n}"><span class="sr">Line </span>${n}</span>`)
		.join("")}</div>`;
}
