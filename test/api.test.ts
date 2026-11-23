import { SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { ELEVATOR, pollAt, resetStorage } from "./helpers.ts";

beforeEach(resetStorage);

describe("API", () => {
	it("lists open outages", async () => {
		await pollAt(0, { alerts: [ELEVATOR] });

		const response = await SELF.fetch("https://example.com/api/outages/open");
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual([
			expect.objectContaining({
				alert_id: ELEVATOR.id,
				station: "Castle Frank",
				device_code: "5D1L",
			}),
		]);
	});

	it("reports collector status", async () => {
		await pollAt(0, { alerts: [ELEVATOR] });

		const response = await SELF.fetch("https://example.com/api/status");
		expect(await response.json()).toMatchObject({ open_outages: 1 });
	});

	it("returns 404 for unknown paths", async () => {
		const response = await SELF.fetch("https://example.com/nope");
		expect(response.status).toBe(404);
	});
});
