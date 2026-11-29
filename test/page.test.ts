import { SELF, env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { describeAlert, formatDuration } from "../src/describe.ts";
import { renderAll } from "../src/render.ts";
import { ELEVATOR, ESCALATOR, minute, pollAt, resetStorage } from "./helpers.ts";

beforeEach(resetStorage);

/** The homepage as rendered at test minute `at`, not the wall clock. */
async function page(at?: number): Promise<string> {
	if (at !== undefined) await renderAll(env, minute(at));
	const response = await SELF.fetch("https://example.com/");
	expect(response.status).toBe(200);
	expect(response.headers.get("content-type")).toContain("text/html");
	return response.text();
}

describe("record page", () => {
	it("says so when there are no readings yet", async () => {
		const html = await page();
		expect(html).toContain("No readings yet.");
	});

	it("lists what is out of service, elevators first", async () => {
		await pollAt(0, { alerts: [ESCALATOR, ELEVATOR] });
		const html = await page(0);

		expect(html).toContain('<span class="big">1</span> elevator out of service</h2>');
		expect(html.indexOf("Elevator 5D1L")).toBeLessThan(html.indexOf("Escalator 6Y1E"));
		expect(html).toContain('<span class="bullet l2"><span class="sr">Line </span>2</span>');
		expect(html).toContain('Alerts ended in the last 7 days <span class="count">0</span>');
		expect(html).toContain("No matching alerts recorded.");
	});

	it("moves an outage to back in service when it ends", async () => {
		await pollAt(0, { alerts: [ELEVATOR] });
		await pollAt(1, { alerts: [] });
		const html = await page(1);

		expect(html).toContain('<span class="big">0</span> elevators out of service</h2>');
		expect(html).toContain('Alerts ended in the last 7 days <span class="count">1</span>');
	});

	it("leads with how long each elevator has been out, longest first", async () => {
		const FINCH = {
			id: "90001",
			header: "Finch: Elevator 22Y3L out of service between bus platform and bus concourse.",
		};
		// Readings every minute, so neither outage spans a gap.
		for (let n = 0; n <= 40; n++)
			await pollAt(n, { alerts: n < 10 ? [ELEVATOR] : [ELEVATOR, FINCH] });
		const html = await page(40);

		expect(html).toContain('<span class="big">2</span> elevators out of service</h2>');
		expect(html).toContain("At 2 stations, longest out first.");
		const list = html.slice(html.indexOf('id="elevators"'));
		expect(list.indexOf("Castle Frank")).toBeLessThan(list.indexOf("Finch"));
		expect(list).toContain('<strong class="dur">Out at least 40 min so far</strong>');
		expect(list).toContain('<strong class="dur">Out 30 min so far</strong>');
	});

	it("counts an outage from the TTC start when it began before the first sighting", async () => {
		await pollAt(0, { alerts: [ESCALATOR] });
		await pollAt(1, { alerts: [ESCALATOR, { ...ELEVATOR, start: minute(0) - 3 * 86_400 }] });
		const html = await page(1);

		expect(html).toContain('<strong class="dur">Out 3 days so far</strong>');
		expect(html).toContain("(TTC date)");
	});

	it("says so when no elevator is out", async () => {
		await pollAt(0, { alerts: [ESCALATOR] });
		expect(await page(0)).toContain("No elevator alerts at the latest reading.");
	});

	it("escapes alert text from the feed", async () => {
		await pollAt(0, {
			alerts: [
				{ id: "x1", header: 'Union: Elevator 1Y1L out of service <img src=x onerror="alert(1)">' },
			],
		});
		const html = await page();

		expect(html).not.toContain("<img src=x");
		expect(html).toContain("&lt;img src=x");
	});
});

describe("describeAlert", () => {
	it("reads where the device runs and why it is out", () => {
		expect(
			describeAlert(
				"Kipling: Escalator 16B3E out of service from Line 2 platform to bus platform due to a technical problem.",
				"Kipling",
			),
		).toEqual({ where: "From Line 2 platform to bus platform", reason: "Technical problem" });
		expect(
			describeAlert(
				"Castle Frank: Elevator 5D1L out of service between Castle Frank Rd entrance and Line 2 platform while we perform maintenance. Elevator is expected to be back in service November 26, 2026.",
				"Castle Frank",
			),
		).toEqual({
			where: "Between Castle Frank Rd entrance and Line 2 platform",
			reason: "Maintenance",
		});
	});

	it("falls back to the header without its station", () => {
		expect(describeAlert("Union: Elevators are being upgraded", "Union")).toEqual({
			where: "Elevators are being upgraded",
			reason: null,
		});
	});
});

describe("formatDuration", () => {
	it("uses minutes, then hours, then days", () => {
		expect(formatDuration(42 * 60)).toBe("42 min");
		expect(formatDuration(5 * 3600 + 12 * 60)).toBe("5 h 12 min");
		expect(formatDuration(1444 * 86_400)).toBe("1,444 days");
	});
});

describe("link previews", () => {
	it("describe a station by what is out and how often", async () => {
		await pollAt(0, { alerts: [ELEVATOR] });
		const html = await (await SELF.fetch("https://example.com/stations/Castle%20Frank")).text();
		expect(html).toMatch(
			/<meta property="og:description" content="1 out of service now\. 1 elevator and escalator outage recorded at Castle Frank since [^"]+\.">/,
		);
	});
});

describe("folded sections", () => {
	it("folds escalators and back in service, keeps elevators open", async () => {
		await pollAt(0, {
			alerts: [
				ELEVATOR,
				ESCALATOR,
				{
					...ESCALATOR,
					id: "x2",
					header: "Union: Escalator 9Y8E out of service from concourse to Line 1 platform.",
				},
			],
		});
		await pollAt(1, { alerts: [ELEVATOR, ESCALATOR] }); // Union escalator back in service
		const html = await page(1);

		expect(html).toMatch(/<details class="fold"><summary><h2 id="escalators">/);
		expect(html).toMatch(/<details class="fold"><summary><h2 id="back">/);
		expect(html).not.toMatch(/<summary><h2 id="elevators">/);
	});
});
