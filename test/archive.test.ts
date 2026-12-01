import { SELF, env } from "cloudflare:test";
import { beforeEach, expect, it } from "vite-plus/test";
import { dayStart, formatDateTime, localDay, shiftDay } from "../src/describe.ts";
import { renderAll } from "../src/render.ts";
import { ELEVATOR, ESCALATOR, minute, pollAt, resetStorage } from "./helpers.ts";

beforeEach(resetStorage);
const get = (path: string) => SELF.fetch("https://example.com" + path);
const body = async (path: string) => (await get(path)).text();
const castle = "/stations/Castle%20Frank";
it("finds a station, including stations with no recorded notices", async () => {
	await pollAt(0, { alerts: [ELEVATOR] });
	expect(await body("/")).toContain('action="/station"');
	const response = await SELF.fetch("https://example.com/station?name=Castle+Frank", {
		redirect: "manual",
	});
	expect(response.headers.get("location")).toBe(castle);
	expect(await body(castle)).toContain('href="/incidents/1"');
	expect(await body("/stations/Bathurst")).toContain("No matching alerts recorded");
	expect((await get("/stations/Nowhere")).status).toBe(404);
	expect((await get("/stations/%xx")).status).toBe(400);
	expect((await get("/incidents/404")).status).toBe(404);
});
it("keeps closed incidents and dates reachable after the recent window", async () => {
	await pollAt(0, { alerts: [{ ...ELEVATOR, start: minute(0) - 86400 }] });
	await pollAt(1, { alerts: [] });
	await pollAt(8 * 1440, { alerts: [] });
	await renderAll(env, minute(8 * 1440));
	expect(await (await get("/api/outages/recent")).json()).toEqual([]);
	const detail = await body("/incidents/1");
	expect(detail).toContain("Removed from the feed");
	expect(detail).toContain(formatDateTime(minute(0) - 86400));
	expect(detail).toContain(formatDateTime(minute(0)));
	expect(await body(castle)).toContain('href="/incidents/1"');
});
it("keeps the initial estimate, later estimate and return to the first one", async () => {
	const notice = { ...ELEVATOR, start: minute(1), end: minute(120) };
	await pollAt(0, { alerts: [notice] });
	await pollAt(1, { alerts: [notice] });
	await pollAt(2, { alerts: [{ ...notice, end: minute(240) }] });
	await pollAt(3, { alerts: [notice] });
	const detail = await body("/incidents/1");
	const events = detail.slice(detail.indexOf("Notice history"));
	expect(events.match(/<li>/g)).toHaveLength(3);
	expect(events.indexOf(formatDateTime(minute(120)))).toBeLessThan(
		events.indexOf(formatDateTime(minute(240))),
	);
	expect(events.lastIndexOf(formatDateTime(minute(120)))).toBeGreaterThan(
		events.indexOf(formatDateTime(minute(240))),
	);
});
it("distinguishes expiry from withdrawal, and keeps re-used IDs in separate records", async () => {
	const first = { ...ELEVATOR, end: minute(2) };
	await pollAt(0, { alerts: [first] });
	await pollAt(2, { alerts: [first] });
	await pollAt(3, { alerts: [{ ...ELEVATOR, header: ELEVATOR.header + " Revised wording." }] });
	expect(await body("/incidents/1")).toContain("Active period expired or changed");
	expect(await body("/incidents/1")).not.toContain("Revised wording.");
	expect(await body("/incidents/2")).toContain("Revised wording.");
});
it("identifies the two Castle Frank travel directions only for a mapped device", async () => {
	const notice = {
		...ELEVATOR,
		header:
			"Castle Frank: Elevator 5D2L out of service between entrance and Line 2 eastbound platform.",
	};
	await pollAt(0, { alerts: [notice, ESCALATOR] });
	const detail = await body("/incidents/1");
	expect(detail).toContain("Travel west to Sherbourne");
	expect(detail).toContain("Continue east to Broadview");
	expect(await body("/incidents/2")).not.toContain("Entering the station.");
});
it("streams a date-filtered CSV with separate clocks and provenance", async () => {
	await pollAt(0, { alerts: [{ ...ELEVATOR, header: ELEVATOR.header + ' "Notice, updated"' }] });
	await pollAt(1, { alerts: [ESCALATOR] });
	const day = localDay(minute(0));
	const csv = await body(castle + "/export.csv?from=" + day + "&to=" + day);
	expect(csv).toContain('"https://example.com/incidents/1"');
	expect(csv).toContain('""Notice, updated""');
	expect(csv).toContain("open-data-licence");
	expect(csv).toContain("first_observed_inactive_utc");
	expect(csv).not.toContain("St Andrew");
	const past = shiftDay(day, -2);
	expect((await body(castle + "/export.csv?to=" + past)).trim().split("\r\n")).toHaveLength(1);
	expect((await get(castle + "?from=2026-02-30")).status).toBe(400);
	expect((await get(castle + "?from=2026-11-23&to=2026-11-22")).status).toBe(400);
	expect((await get(castle + "?from=2026-12-01")).status).toBe(200);
});
it("includes gaps before first sighting and avoids projecting an active record into future dates", async () => {
	await pollAt(0, { alerts: [] });
	await pollAt(7, { alerts: [ELEVATOR] });
	expect(await body("/incidents/1")).toContain("Observation gaps");
	expect(await body(castle)).toContain("Collection gaps");
	expect(await body(castle + "?from=2030-01-01")).not.toContain('href="/incidents/1"');
});
it("withholds the weekly brief until seven complete local days then links station records", async () => {
	await pollAt(0, { alerts: [ELEVATOR] });
	expect(await body("/weekly")).toContain("No full week of records");
	await pollAt(8 * 1440, { alerts: [ELEVATOR] });
	const html = await body("/weekly");
	expect(html).toContain("On 1 elevator at 1 station.");
	expect(html).toContain("still out when the week ended");
	expect(html).toContain("Castle Frank");
	expect(html).toContain("/weekly?through=");
	expect(await body(castle)).toContain("Elevator alert timeline");
});
it("uses Toronto calendar boundaries on daylight saving changes", () => {
	expect(dayStart("2026-03-09")! - dayStart("2026-03-08")!).toBe(23 * 3600);
	expect(dayStart("2026-11-02")! - dayStart("2026-11-01")!).toBe(25 * 3600);
});
it("holds a mass-clear on the first empty feed and waits for a newer reading", async () => {
	const alerts = Array.from({ length: 5 }, (_, i) => ({ ...ELEVATOR, id: String(i) }));
	await pollAt(0, { alerts });
	expect(await pollAt(1, { alerts: [] })).toMatchObject({ healthy: false });
	expect(await pollAt(2, { alerts: [], feedAgeS: 61 })).toMatchObject({ healthy: false });
	expect(await pollAt(3, { alerts: [] })).toMatchObject({ closed: 5 });
});

it("paginates a station and exports beyond the first SQL batch", async () => {
	await pollAt(0, { alerts: [ELEVATOR] });
	await pollAt(1, { alerts: [] });
	await env.DB.prepare(`WITH RECURSIVE ids(n) AS (
		SELECT 1 UNION ALL SELECT n+1 FROM ids WHERE n<104
	) INSERT INTO outages(alert_id, alert_hash, station, device_type, device_code,header,
	stop_ids,observed_start, observed_end)
	SELECT 'test-'||n,'hash','Castle Frank','Elevator','5D1L','Castle Frank test alert','[]',?,? FROM ids`)
		.bind(minute(0), minute(1))
		.run();
	const page = await body(castle);
	expect(page.match(/class="row"/g)).toHaveLength(40);
	expect(await body(castle + "?before=66")).toContain('href="/incidents/65"');
	const csv = await body(castle + "/export.csv");
	const lines = csv.trimEnd().split("\r\n");
	expect(lines).toHaveLength(106);
	expect(new Set(lines.slice(1).map((l) => l.split(",")[0])).size).toBe(105);
});

it("distinguishes concurrent devices from repeat episodes on a single device in the weekly brief", async () => {
	const second = {
		id: "other",
		header: "Castle Frank: Elevator 5D2L out of service between street and platform.",
	};
	await pollAt(0, { alerts: [] });
	await pollAt(1441, { alerts: [ELEVATOR, second] });
	await pollAt(1442, { alerts: [second] });
	await pollAt(1443, { alerts: [ELEVATOR] });
	await pollAt(8 * 1440, { alerts: [] });
	const brief = await body("/weekly");
	// 5D1L's two alerts a minute apart are one outage; 5D2L overlapped it.
	expect(brief).toContain("On 2 elevators at 1 station.");
	expect(brief).toContain("Castle Frank had 2 elevators out at the same time, for 2 min");
	// The shared link's preview and title carry the week's numbers.
	expect(brief).toMatch(
		/<meta property="og:description" content="2 elevator outages at 1 station, [^"]+ \d{4}\. None were breakdowns\.">/,
	);
	expect(brief).toMatch(/<meta property="og:title" content="Elevator outages, [^"]+ \d{4}">/);
});

it("opens a station with each device's status and time out since recording began", async () => {
	const second = {
		id: "other",
		header: "Castle Frank: Elevator 5D2L out of service between street and platform.",
	};
	for (let n = 0; n <= 120; n++)
		await pollAt(n, {
			alerts: [...(n < 60 ? [ELEVATOR] : []), ...(n >= 30 ? [second] : [])],
		});
	const html = await body(castle);
	const cards = html.slice(html.indexOf('id="devices"'), html.indexOf('id="alerts"'));
	expect(cards.indexOf("Elevator 5D2L")).toBeLessThan(cards.indexOf("Elevator 5D1L"));
	expect(cards).toContain("Out 1 h 30 min so far");
	expect(cards).toContain("Last out for at least 1 h 0 min");
	expect(cards).toContain("1 h 0 min (50% of the time)");
	expect(cards).toContain("Out now");
	expect(await body(castle + "?from=2026-11-01")).not.toContain('id="devices"');
});
