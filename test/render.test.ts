import { SELF, env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { freshen } from "../src/page.ts";
import { renderAll } from "../src/render.ts";
import { ELEVATOR, ESCALATOR, minute, pollAt, resetStorage } from "./helpers.ts";

beforeEach(resetStorage);

async function hours(): Promise<{ healthy: number; unhealthy: number }> {
	const row = await env.DB.prepare(
		`SELECT SUM(healthy) AS healthy, SUM(unhealthy) AS unhealthy FROM poll_hours`,
	).first<{ healthy: number; unhealthy: number }>();
	return { healthy: row?.healthy ?? 0, unhealthy: row?.unhealthy ?? 0 };
}

describe("pre-rendering", () => {
	it("stores the page and every API response", async () => {
		await pollAt(0, { alerts: [ELEVATOR] });
		expect(await renderAll(env, minute(1))).toBe(4);

		const { results } = await env.DB.prepare(`SELECT path FROM rendered ORDER BY path`).all<{
			path: string;
		}>();
		expect(results.map((r) => r.path)).toEqual([
			"/",
			"/api/outages/open",
			"/api/outages/recent",
			"/api/status",
		]);
	});

	it("serves the stored page until the next render", async () => {
		await pollAt(0, { alerts: [ELEVATOR] });
		await renderAll(env, minute(0) + 30);
		await pollAt(1, { alerts: [ELEVATOR, ESCALATOR] });

		const before = await (await SELF.fetch("https://example.com/api/status")).json();
		expect(before).toMatchObject({ open_outages: 1 });

		await renderAll(env, minute(1) + 30);
		const after = await (await SELF.fetch("https://example.com/api/status")).json();
		expect(after).toMatchObject({ open_outages: 2 });
	});

	it("counts readings per hour, once per minute", async () => {
		await pollAt(0, { alerts: [] });
		await pollAt(1, { fail: "HTTP 503" });
		await pollAt(2, { alerts: [] });
		await pollAt(2, { alerts: [] }); // duplicate run

		expect(await hours()).toEqual({ healthy: 2, unhealthy: 1 });
	});
});

describe("freshen", () => {
	const html = `<li>Last reading <b>10:00</b> <span class="ago">(just now)</span></li><!--page-notice-->`;

	it("updates how long ago the last reading was", () => {
		expect(freshen(html, 1000, 1000, 1000 + 120)).toContain('<span class="ago">(2 min ago)</span>');
	});

	it("warns when the stored page has stopped updating", () => {
		expect(freshen(html, 1000, 1000, 1000 + 120)).not.toContain("hasn't updated since");
		expect(freshen(html, 1000, 1000, 1000 + 600)).toContain("This page hasn't updated since");
	});
});

describe("elevator record", () => {
	const FINCH = {
		id: "90001",
		header: "Finch: Elevator 22Y3L out of service between bus platform and bus concourse.",
	};

	async function timeline(now: number): Promise<string> {
		await renderAll(env, now);
		const html = await (await SELF.fetch("https://example.com/")).text();
		expect(html).toContain("Elevator outages, last 7 days");
		return html.slice(
			html.indexOf('<ul class="tl">'),
			html.indexOf("</ul>", html.indexOf('<ul class="tl">')),
		);
	}

	it("describes one elevator that is still out", async () => {
		await pollAt(0, { alerts: [ELEVATOR, ESCALATOR] });
		const tl = await timeline(minute(90));

		expect(tl).toContain('<span class="tl-facts">Out 1 h 30 min so far</span>');
		expect(tl.match(/class="tl-row"/g)).toHaveLength(1); // escalators are not on the timeline
	});

	it("describes one elevator that came back", async () => {
		await pollAt(0, { alerts: [ELEVATOR] });
		await pollAt(60, { alerts: [] });
		const tl = await timeline(minute(61));

		expect(tl).toContain('<span class="tl-facts">Out once, for 1 h 0 min</span>');
	});

	it("counts repeat outages of the same elevator and gives the longest", async () => {
		await pollAt(0, { alerts: [ELEVATOR] });
		await pollAt(30, { alerts: [] });
		await pollAt(40, { alerts: [ELEVATOR] });
		await pollAt(140, { alerts: [] });
		const tl = await timeline(minute(141));

		expect(tl).toContain('<span class="tl-facts">Out 2 times, longest 1 h 40 min</span>');
		expect(tl.match(/class="tl-row"/g)).toHaveLength(1);
	});

	it("says 'at least' when the TTC's start date is earlier than our first sighting", async () => {
		await pollAt(0, { alerts: [{ ...ELEVATOR, start: minute(0) - 3 * 86_400 }] });
		const tl = await timeline(minute(90));

		expect(tl).toContain('<span class="tl-facts">Out at least 1 h 30 min so far</span>');
	});

	it("lists elevators still out before ones that came back", async () => {
		await pollAt(0, { alerts: [FINCH, ELEVATOR] });
		await pollAt(30, { alerts: [ELEVATOR] });
		const tl = await timeline(minute(31));

		expect(tl.indexOf("Castle Frank")).toBeLessThan(tl.indexOf("Finch"));
		expect(tl).toContain('<span class="tl-facts">Out once, for 30 min</span>');
	});

	it("shows no totals across elevators", async () => {
		await pollAt(0, { alerts: [FINCH, ELEVATOR] });
		await renderAll(env, minute(30));
		const html = await (await SELF.fetch("https://example.com/")).text();

		expect(html).not.toContain("combined");
		expect(html).not.toContain('class="days"');
	});
});
