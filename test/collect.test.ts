import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { ELEVATOR, ESCALATOR, minute, pollAt, resetStorage } from "./helpers.ts";

interface OutageRow {
	alert_id: string;
	station: string | null;
	device_code: string | null;
	header: string;
	observed_start: number;
	observed_end: number | null;
	uncertain: number;
}

async function outages(): Promise<OutageRow[]> {
	const { results } = await env.DB.prepare(
		`SELECT alert_id, station, device_code, header, observed_start, observed_end, uncertain
		 FROM outages ORDER BY id`,
	).all<OutageRow>();
	return results;
}

async function count(sql: string): Promise<number> {
	const row = await env.DB.prepare(sql).first<{ n: number }>();
	return row?.n ?? 0;
}

beforeEach(resetStorage);

describe("collect", () => {
	it("opens an outage when an alert appears and closes it when the alert disappears", async () => {
		await pollAt(0, { alerts: [] });
		await pollAt(1, { alerts: [ELEVATOR] });
		await pollAt(2, { alerts: [ELEVATOR] });
		await pollAt(3, { alerts: [] });

		expect(await outages()).toEqual([
			expect.objectContaining({
				alert_id: ELEVATOR.id,
				station: "Castle Frank",
				device_code: "5D1L",
				observed_start: minute(1),
				observed_end: minute(3),
				uncertain: 0,
			}),
		]);
	});

	it("does not close outages when the fetch fails", async () => {
		await pollAt(0, { alerts: [ELEVATOR, ESCALATOR] });
		const outcome = await pollAt(1, { fail: "HTTP 503" });

		expect(outcome).toMatchObject({ healthy: false, error: "HTTP 503" });
		expect((await outages()).map((outage) => outage.observed_end)).toEqual([null, null]);
		expect(await count(`SELECT COUNT(*) AS n FROM polls WHERE healthy = 0`)).toBe(1);
	});

	it("does not close outages when the feed is stale", async () => {
		await pollAt(0, { alerts: [ELEVATOR] });
		const outcome = await pollAt(1, { alerts: [], feedAgeS: 600 });

		expect(outcome).toMatchObject({ healthy: false });
		expect((await outages())[0].observed_end).toBeNull();
	});

	it("marks outages that were open across a polling gap as uncertain", async () => {
		await pollAt(0, { alerts: [ELEVATOR, ESCALATOR] });
		await pollAt(1, { alerts: [ELEVATOR, ESCALATOR] });
		// No healthy polls for ten minutes, then the elevator alert is gone.
		const outcome = await pollAt(12, { alerts: [ESCALATOR] });

		expect(outcome).toMatchObject({ healthy: true, afterGap: true, closed: 1 });
		expect(await outages()).toEqual([
			expect.objectContaining({ alert_id: ELEVATOR.id, observed_end: minute(12), uncertain: 1 }),
			expect.objectContaining({ alert_id: ESCALATOR.id, observed_end: null, uncertain: 1 }),
		]);
	});

	it("waits until a scheduled alert starts before opening an outage", async () => {
		const scheduled = { ...ELEVATOR, start: minute(3), end: minute(5) };
		await pollAt(0, { alerts: [scheduled] });
		expect(await outages()).toEqual([]);
		expect(await count(`SELECT COUNT(*) AS n FROM alert_versions`)).toBe(1);

		await pollAt(3, { alerts: [scheduled] });
		await pollAt(5, { alerts: [scheduled] });
		expect(await outages()).toEqual([
			expect.objectContaining({ observed_start: minute(3), observed_end: minute(5) }),
		]);
	});

	it("ignores a duplicate run for the same minute", async () => {
		await pollAt(0, { alerts: [] });
		await pollAt(1, { alerts: [ELEVATOR] });
		const duplicate = await pollAt(1, { alerts: [] });

		expect(duplicate).toMatchObject({ duplicate: true });
		expect(await count(`SELECT COUNT(*) AS n FROM polls`)).toBe(2);
		expect((await outages())[0].observed_end).toBeNull();
	});

	it("keeps one outage when the TTC edits an alert's text", async () => {
		await pollAt(0, { alerts: [ELEVATOR] });
		const edited = { ...ELEVATOR, header: `${ELEVATOR.header} Use the Bloor St entrance instead.` };
		const outcome = await pollAt(1, { alerts: [edited] });

		expect(outcome).toMatchObject({ opened: 0, edited: 1 });
		expect(await outages()).toEqual([
			expect.objectContaining({ header: edited.header, observed_end: null }),
		]);
		expect(await count(`SELECT COUNT(*) AS n FROM alert_versions`)).toBe(2);
	});

	it("stores one snapshot per distinct set of alerts", async () => {
		const first = await pollAt(0, { alerts: [ELEVATOR] });
		// Same alerts, new feed timestamp: the raw bytes differ but nothing is saved.
		const second = await pollAt(1, { alerts: [ELEVATOR] });
		const third = await pollAt(2, { alerts: [ELEVATOR, ESCALATOR] });

		expect(
			[first, second, third].map((outcome) => "snapshotSaved" in outcome && outcome.snapshotSaved),
		).toEqual([true, false, true]);
		const listed = await env.SNAPSHOTS.list({ prefix: "snapshots/" });
		expect(listed.objects).toHaveLength(2);
	});

	it("keeps the bytes of a feed it cannot decode", async () => {
		const outcome = await pollAt(0, { alerts: [] }).then(() =>
			// Swap in garbage bytes by failing the decode step directly.
			import("../src/collect.ts").then(({ collect }) =>
				collect(env, minute(1) * 1000, {
					now: () => (minute(1) + 2) * 1000,
					fetchBytes: async () => ({
						ok: true,
						status: 200,
						bytes: new TextEncoder().encode("<html>maintenance</html>"),
					}),
				}),
			),
		);

		expect(outcome).toMatchObject({ healthy: false });
		expect((await env.SNAPSHOTS.list({ prefix: "failed/" })).objects).toHaveLength(1);
	});
});
