import { describe, expect, it } from "vite-plus/test";
import type { OutageRecord } from "../src/page-data.ts";
import {
	causeOf,
	renderWeek,
	summarizeWeek,
	weekDuration,
	weekRange,
	weeklyDescription,
} from "../src/weekly.ts";

const H = 3600;
// Tue 24 Nov 2026, 00:00 Toronto time, and the start of the next week.
const START = 1_795_496_400;
const END = START + 7 * 24 * H;

let id = 0;
function outage(
	station: string,
	code: string,
	from: number,
	to: number | null,
	why = "while we perform maintenance",
	more: Partial<OutageRecord> = {},
): OutageRecord {
	id++;
	return {
		id,
		alert_id: String(id),
		alert_hash: "h",
		station,
		device_type: "Elevator",
		device_code: code,
		header: `${station}: Elevator ${code} out of service between concourse and platform ${why}.`,
		reported_start: null,
		reported_end: null,
		observed_start: from,
		observed_end: to,
		uncertain: 0,
		...more,
	};
}

describe("weekly brief", () => {
	const records = [
		// Two alerts five minutes apart: one outage.
		outage("Union", "7Y2L", START + 2 * H, START + 3 * H),
		outage("Union", "7Y2L", START + 3 * H + 240, START + 4 * H),
		// Out again later the same week.
		outage("Union", "7Y2L", START + 50 * H, START + 51 * H),
		// A breakdown.
		outage("Caledonia", "ELV02-B", START + 80 * H, START + 120 * H, "due to a technical problem"),
		// Three elevators at one station, all out together for 6 hours.
		outage("Kennedy", "16D1L", START - 10 * H, START + 6 * H),
		outage("Kennedy", "16D2L", START - 10 * H, START + 6 * H),
		outage("Kennedy", "16D3L", START - 9 * H, START + 8 * H),
		// Still out at the end, and an escalator that is never counted.
		outage("Finch West", "11S1L", END - 2 * H, null),
		{ ...outage("Finch", "22E1", START, START + H), device_type: "Escalator" },
		// Ended before the week began.
		outage("Bathurst", "3B1L", START - 30 * H, START - 20 * H),
	];
	const s = summarizeWeek(records, START, END, END + 5 * H, START - 48 * H);

	it("counts outages, elevators and stations", () => {
		expect(s.outages).toHaveLength(7);
		expect(s.elevators).toBe(6);
		expect(s.stations).toBe(4);
	});

	it("sorts outages by the reason the TTC gave", () => {
		expect(s.causes).toEqual({ breakdown: 1, maintenance: 6, other: 0 });
		expect(causeOf("Elevator out of service while we perform an inspection.")).toBe("maintenance");
		expect(causeOf("Escalator out of service due to an investigation.")).toBe("other");
	});

	it("takes the median length from the outages that ended in the week, at full length", () => {
		// Ended: Union 2 h and 1 h, Caledonia 40 h, Kennedy 16 h, 16 h and 17 h.
		expect(s.ended).toBe(6);
		expect(s.median).toBe(16 * H);
		expect(s.longest?.station).toBe("Caledonia");
		expect(s.longest?.length).toBe(40 * H);
	});

	it("finds elevators still out, repeats and elevators out together", () => {
		expect(s.stillOut.map((o) => o.station)).toEqual(["Finch West"]);
		expect(s.stillOut[0].length).toBe(2 * H);
		expect(s.repeats.map((g) => [g[0].station, g.length])).toEqual([["Union", 2]]);
		expect(s.together).toEqual([
			{ station: "Kennedy", count: 3, devices: ["16D1L", "16D2L", "16D3L"], length: 15 * H },
		]);
	});

	it("writes the page and the link preview without dot separators", () => {
		const html = renderWeek({
			summary: s,
			previous: null,
			healthy: 10_000,
			gaps: [],
			firstDay: "2026-11-24",
			through: "2026-11-30",
		});
		expect(html).toContain("On 6 elevators at 4 stations.");
		expect(html).toContain("Kennedy had 3 elevators out at the same time, for 15 h 0 min");
		expect(html).toContain("Out 2 times, longest 2 h 0 min, maintenance");
		expect(html).toContain("Out 40 h 0 min, breakdown");
		expect(html).toContain("still out when the week ended");
		expect(html).not.toContain("·");
		expect(weeklyDescription(s)).toBe(
			"7 elevator outages at 4 stations, 24 to 30 November 2026. 1 was a breakdown. Median length 16 h 0 min.",
		);
	});

	it("compares with the week before only when it is given", () => {
		const previous = summarizeWeek(records, START - 7 * 24 * H, START, END, START - 48 * H);
		const html = renderWeek({
			summary: s,
			previous,
			healthy: 10_000,
			gaps: [],
			firstDay: "2026-11-24",
			through: "2026-11-30",
		});
		expect(html).toContain("4 the week before.");
	});
});

it("formats week lengths and ranges", () => {
	expect(weekDuration(42 * 60)).toBe("42 min");
	expect(weekDuration(39 * H + 47 * 60)).toBe("39 h 47 min");
	expect(weekDuration(53 * H + 48 * 60)).toBe("2 days 6 h");
	expect(weekDuration(72 * H)).toBe("3 days");
	expect(weekRange(START, END)).toBe("24 to 30 November 2026");
	expect(weekRange(START + 3 * 24 * H, END + 3 * 24 * H)).toBe("27 November to 3 December 2026");
});
