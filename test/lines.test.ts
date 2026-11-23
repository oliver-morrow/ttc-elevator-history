import { expect, it } from "vite-plus/test";
import { linesFor } from "../src/lines.ts";

it("uses the line the alert names for that device", () => {
	expect(
		linesFor(
			"Bloor-Yonge: Elevator 13Y1L out of service between north concourse and Line 1 southbound platform.",
			"Bloor-Yonge",
		),
	).toEqual([1]);
});

it("falls back to every line at the station", () => {
	expect(
		linesFor(
			"Kennedy: Elevator 16D3L out of service between bus platform A and concourse.",
			"Kennedy",
		),
	).toEqual([2, 5]);
	expect(
		linesFor(
			"Finch: Elevator 22Y3L out of service between bus platform and bus concourse.",
			"Finch",
		),
	).toEqual([1]);
});

it("gives no line for an unknown station", () => {
	expect(linesFor("Nowhere: Elevator 1 out of service.", "Nowhere")).toEqual([]);
});
