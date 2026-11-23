import type { Alert } from "./feed.ts";

export async function sha256Hex(text: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Hash of the parts of an alert we track. The feed header timestamp is left out on
 * purpose: the TTC regenerates the feed every 30 seconds, so the raw bytes always differ.
 */
export function alertHash(alert: Alert): Promise<string> {
	return sha256Hex(
		JSON.stringify([alert.id, alert.header, alert.description, alert.stopIds, alert.periods]),
	);
}

/** Hash of the whole set of alerts, independent of their order in the feed. */
export function feedContentHash(alertHashes: Map<string, string>): Promise<string> {
	const lines = [...alertHashes]
		.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
		.map(([id, hash]) => `${id}:${hash}`);
	return sha256Hex(lines.join("\n"));
}
