import { SELF } from "cloudflare:test";
import { beforeEach, expect, it } from "vite-plus/test";
import { resetStorage } from "./helpers.ts";

beforeEach(resetStorage);

it("sends security headers on every response", async () => {
	for (const path of ["/", "/api/status", "/nope"]) {
		const response = await SELF.fetch(`https://example.com${path}`);
		expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
		expect(response.headers.get("x-content-type-options")).toBe("nosniff");
		expect(response.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
	}
});

it("refuses anything but GET", async () => {
	const response = await SELF.fetch("https://example.com/api/status", { method: "POST" });
	expect(response.status).toBe(405);
});
