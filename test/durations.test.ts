import { describe, expect, it } from "vite-plus/test";
import { mergeOutages, outageStart, startKnown, summarizeDevices } from "../src/durations.ts";
import type { OutageRecord } from "../src/page-data.ts";

const H = 3600;
let nextId = 1;
function rec(
	code: string,
	start: number,
	end: number | null,
	extra: Partial<OutageRecord> = {},
): OutageRecord {
	return {
		id: nextId++,
		alert_id: String(nextId),
		alert_hash: "h",
		station: "Castle Frank",
		device_type: "Elevator",
		device_code: code,
		header: `Castle Frank: Elevator ${code} out of service between street and platform.`,
		reported_start: null,
		reported_end: null,
		observed_start: start,
		observed_end: end,
		uncertain: 0,
		...extra,
	};
}

describe("outage start", () => {
	it("uses the TTC start only when it is earlier than the first sighting", () => {
		expect(outageStart(rec("A", 10 * H, null, { reported_start: 2 * H }))).toBe(2 * H);
		expect(outageStart(rec("A", 10 * H, null, { reported_start: 12 * H }))).toBe(10 * H);
	});

	it("is a lower bound when first seen on the first reading or after a gap", () => {
		expect(startKnown(rec("A", 0, null), 0)).toBe(false);
		expect(startKnown(rec("A", 5 * H, null, { uncertain: 1 }), 0)).toBe(false);
		expect(startKnown(rec("A", 5 * H, null), 0)).toBe(true);
		expect(startKnown(rec("A", 0, null, { reported_start: 0 }), 0)).toBe(true);
	});
});

describe("mergeOutages", () => {
	it("joins a reissued notice into one outage and keeps separate failures apart", () => {
		const outages = mergeOutages(
			[rec("A", 1 * H, 2 * H), rec("A", 2 * H + 120, 3 * H), rec("A", 10 * H, null)],
			20 * H,
			0,
		);
		expect(outages.map((o) => [o.start / H, o.end / H, o.open])).toEqual([
			[1, 3, false],
			[10, 20, true],
		]);
	});
});

describe("summarizeDevices", () => {
	it("totals each device's own time out since recording began", () => {
		const [a, b] = summarizeDevices(
			[
				rec("A", 10 * H, 12 * H),
				rec("A", 20 * H, 21 * H),
				rec("A", 30 * H, 34 * H),
				rec("B", 90 * H, null),
			],
			0,
			100 * H,
		);
		// B is out now, so it leads.
		expect(b.deviceCode).toBe("A");
		expect(a.deviceCode).toBe("B");
		expect(a.current?.start).toBe(90 * H);
		expect(b.timeOut).toBe(7 * H);
		expect(b.span).toBe(100 * H);
		expect(b.outages).toHaveLength(3);
		expect(b.longest).toBe(4 * H);
		expect(b.median).toBe(2 * H);
	});

	it("does not count time before recording toward the total", () => {
		const [d] = summarizeDevices([rec("A", 10 * H, null, { reported_start: 0 })], 5 * H, 20 * H);
		expect(d.current?.start).toBe(0);
		expect(d.longest).toBe(20 * H);
		expect(d.timeOut).toBe(15 * H);
	});

	it("lists elevators before escalators", () => {
		const summaries = summarizeDevices(
			[rec("E1", 1 * H, null, { device_type: "Escalator" }), rec("A", 1 * H, 2 * H)],
			0,
			10 * H,
		);
		expect(summaries.map((s) => s.deviceType)).toEqual(["Elevator", "Escalator"]);
	});
});
