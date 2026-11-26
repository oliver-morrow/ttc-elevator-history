/**
 * How long devices are out of service. An outage runs from when it started to the first
 * reading without its alert, or to the latest reading while it is still out. It starts at
 * the TTC's published start date when that is earlier than the archive's first sighting
 * (a notice already running when the collector first saw it), otherwise at the first sighting.
 */
import type { OutageRecord } from "./page-data.ts";

/** Alerts for one device this close together are one outage: the TTC reissued the notice. */
export const MERGE_GAP_S = 300;

/** A TTC start this much earlier than the first sighting is worth saying it came from the TTC. */
const TTC_START_NOTE_S = 120;

type Timed = Pick<OutageRecord, "reported_start" | "observed_start" | "observed_end" | "uncertain">;

export function outageStart(o: Timed): number {
	return o.reported_start !== null && o.reported_start < o.observed_start
		? o.reported_start
		: o.observed_start;
}

export function outageEnd(o: Timed, now: number): number {
	return o.observed_end ?? Math.max(now, o.observed_start);
}

export function outageLength(o: Timed, now: number): number {
	return outageEnd(o, now) - outageStart(o);
}

/** True when the start shown is the TTC's date rather than the archive's first sighting. */
export function startFromTtc(o: Timed): boolean {
	return o.reported_start !== null && o.reported_start < o.observed_start - TTC_START_NOTE_S;
}

/**
 * False when the device may have been out before the start we have: there is no TTC start
 * date, and the archive first saw it on its first reading or just after a gap in readings.
 */
export function startKnown(o: Timed, recordStart: number | null): boolean {
	if (o.reported_start !== null) return true;
	if (o.uncertain) return false;
	return recordStart === null || o.observed_start > recordStart + MERGE_GAP_S;
}

export interface Outage<T extends Timed = Timed> {
	start: number;
	end: number;
	open: boolean;
	startKnown: boolean;
	records: T[];
}

/** Joins one device's alerts into outages, oldest first. */
export function mergeOutages<T extends Timed>(
	records: T[],
	now: number,
	recordStart: number | null,
): Outage<T>[] {
	const sorted = [...records].sort((a, b) => outageStart(a) - outageStart(b));
	const out: Outage<T>[] = [];
	for (const r of sorted) {
		const start = outageStart(r);
		const end = outageEnd(r, now);
		const last = out.at(-1);
		if (last && start <= last.end + MERGE_GAP_S) {
			last.end = Math.max(last.end, end);
			last.open ||= r.observed_end === null;
			last.records.push(r);
		} else {
			out.push({
				start,
				end,
				open: r.observed_end === null,
				startKnown: startKnown(r, recordStart),
				records: [r],
			});
		}
	}
	return out;
}

type DeviceRecord = Timed & Pick<OutageRecord, "id" | "header" | "device_type" | "device_code">;

export interface DeviceSummary<T extends DeviceRecord = DeviceRecord> {
	deviceType: string;
	deviceCode: string | null;
	/** The device's most recent alert, for its wording and a link to its record. */
	latest: T;
	outages: Outage<T>[];
	current: Outage<T> | null;
	/** Seconds out of service between the first reading and `now`. */
	timeOut: number;
	/** Seconds between the first reading and `now`. */
	span: number;
	longest: number;
	median: number;
}

/**
 * One summary per device, each from that device's own alerts only. Devices out now come
 * first, longest out first, then the devices with the most time out. Elevators lead.
 */
export function summarizeDevices<T extends DeviceRecord>(
	records: T[],
	recordStart: number,
	now: number,
): DeviceSummary<T>[] {
	const groups = new Map<string, T[]>();
	for (const r of records) {
		if (!r.device_type) continue;
		const key = `${r.device_type}|${r.device_code ?? ""}`;
		groups.set(key, [...(groups.get(key) ?? []), r]);
	}
	const span = Math.max(0, now - recordStart);
	const summaries = [...groups.values()].map((group): DeviceSummary<T> => {
		const outages = mergeOutages(group, now, recordStart);
		const lengths = outages.map((o) => o.end - o.start).sort((a, b) => a - b);
		const mid = Math.floor(lengths.length / 2);
		const current = outages.findLast((o) => o.open) ?? null;
		return {
			deviceType: group[0].device_type!,
			deviceCode: group[0].device_code,
			latest: group.reduce((a, b) => (b.observed_start > a.observed_start ? b : a)),
			outages,
			current,
			timeOut: outages.reduce(
				(sum, o) => sum + Math.max(0, Math.min(o.end, now) - Math.max(o.start, recordStart)),
				0,
			),
			span,
			longest: lengths.at(-1) ?? 0,
			median: lengths.length % 2 ? lengths[mid] : (lengths[mid - 1] + lengths[mid]) / 2,
		};
	});
	const rank = (s: DeviceSummary) => (s.deviceType === "Elevator" ? 0 : 1);
	return summaries.sort(
		(a, b) =>
			rank(a) - rank(b) ||
			Number(b.current !== null) - Number(a.current !== null) ||
			(a.current && b.current ? a.current.start - b.current.start : 0) ||
			b.timeOut - a.timeOut ||
			(a.deviceCode ?? "").localeCompare(b.deviceCode ?? ""),
	);
}
