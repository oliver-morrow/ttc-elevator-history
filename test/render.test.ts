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
