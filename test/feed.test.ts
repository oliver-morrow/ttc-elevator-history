import { describe, expect, it } from "vite-plus/test";
import { type Alert, decodeFeed, isActive, parseDevice } from "../src/feed.ts";
import { REAL_FEED_BASE64 } from "./fixtures/real-feed.ts";

describe("decodeFeed", () => {
	it("decodes a real snapshot of the TTC accessibility feed", () => {
		const bytes = Uint8Array.from(atob(REAL_FEED_BASE64), (char) => char.charCodeAt(0));
		const feed = decodeFeed(bytes);

		expect(feed.timestamp).toBeGreaterThan(1_795_000_000);
		expect(feed.alerts.length).toBeGreaterThan(0);
		for (const alert of feed.alerts) {
			expect(alert.id).not.toBe("");
			expect(alert.header).not.toBe("");
		}
		// Every elevator or escalator alert in the sample names its station and device.
		const deviceAlerts = feed.alerts.filter((alert) => /Elevator|Escalator/.test(alert.header));
		expect(deviceAlerts.length).toBeGreaterThan(0);
		expect(deviceAlerts.filter((alert) => alert.deviceCode === null)).toEqual([]);
	});

	it("rejects bytes that are not a feed", () => {
		expect(() => decodeFeed(new TextEncoder().encode("<html>maintenance</html>"))).toThrow();
	});
});

describe("parseDevice", () => {
	it("reads the station, device type and code from an alert header", () => {
		expect(
			parseDevice(
				"Castle Frank: Elevator 5D1L out of service between Castle Frank Rd entrance and Line 2 platform.",
			),
		).toEqual({ station: "Castle Frank", deviceType: "Elevator", deviceCode: "5D1L" });
		expect(
			parseDevice(
				"Vaughan Metropolitan Centre: Escalator 15S4E out of service from Line 1 platform.",
			),
		).toEqual({
			station: "Vaughan Metropolitan Centre",
			deviceType: "Escalator",
			deviceCode: "15S4E",
		});
	});

	it("returns nulls for headers in another format", () => {
		expect(parseDevice("Elevators at several stations are out of service.")).toEqual({
			station: null,
			deviceType: null,
			deviceCode: null,
		});
	});
});

describe("isActive", () => {
	const alert = (periods: Alert["periods"]): Alert => ({
		id: "1",
		header: "",
		description: "",
		stopIds: [],
		periods,
		station: null,
		deviceType: null,
		deviceCode: null,
	});

	it("treats an alert with no active period as active", () => {
		expect(isActive(alert([]), 1000)).toBe(true);
	});

	it("respects start and end times", () => {
		expect(isActive(alert([{ start: 2000, end: null }]), 1000)).toBe(false);
		expect(isActive(alert([{ start: 500, end: 1000 }]), 1000)).toBe(false);
		expect(isActive(alert([{ start: 500, end: 1500 }]), 1000)).toBe(true);
		expect(
			isActive(
				alert([
					{ start: 2000, end: 3000 },
					{ start: null, end: 1500 },
				]),
				1000,
			),
		).toBe(true);
	});
});

it("keeps hyphenated device codes whole", () => {
	expect(
		parseDevice(
			"Mount Dennis: Elevator ELV03-C out of service between Line 5 concourse and grade.",
		),
	).toMatchObject({ deviceCode: "ELV03-C" });
});
