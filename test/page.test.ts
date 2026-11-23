import { SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { describeAlert, formatDuration } from "../src/describe.ts";
import { ELEVATOR, ESCALATOR, pollAt, resetStorage } from "./helpers.ts";

beforeEach(resetStorage);

async function page(): Promise<string> {
	const response = await SELF.fetch("https://example.com/");
	expect(response.status).toBe(200);
	expect(response.headers.get("content-type")).toContain("text/html");
	return response.text();
}

describe("record page", () => {
	it("says so when there are no readings yet", async () => {
		const html = await page();
		expect(html).toContain("The collector has not recorded a reading yet.");
	});

	it("lists what is out of service and links the summary figures to it", async () => {
		await pollAt(0, { alerts: [ELEVATOR, ESCALATOR] });
		const html = await page();

		expect(html).toContain("Castle Frank");
		expect(html).toContain('<span class="dc">5D1L</span>');
		expect(html).toContain('<a href="#elevators">1 elevator</a>');
		expect(html).toContain('<tbody id="elevators"');
		expect(html).toContain("No outages have ended");
	});

	it("moves an outage to back in service when it ends", async () => {
		await pollAt(0, { alerts: [ELEVATOR] });
		await pollAt(1, { alerts: [] });
		const html = await page();

		expect(html).toContain("No elevators or escalators are listed as out of service right now.");
		expect(html).toContain("Back in service</span>");
	});

	it("keeps the earlier wording of an edited alert, struck through", async () => {
		await pollAt(0, { alerts: [ELEVATOR] });
		await pollAt(1, {
			alerts: [{ ...ELEVATOR, header: `${ELEVATOR.header} Use the Bloor St entrance.` }],
		});
		const html = await page();

		expect(html).toContain(`<del>${ELEVATOR.header}</del>`);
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
