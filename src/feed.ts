import GtfsRealtimeBindings from "gtfs-realtime-bindings";
import type { transit_realtime } from "gtfs-realtime-bindings";

const { FeedMessage } = GtfsRealtimeBindings.transit_realtime;

export const FEED_URL = "https://gtfsrt.ttc.ca/alerts/accessibility?format=binary";
const USER_AGENT = "ttc-elevator-history/0.1 (unofficial; open source)";

export interface ActivePeriod {
	start: number | null; // unix seconds
	end: number | null;
}

/** One alert from the feed, reduced to the fields we store. */
export interface Alert {
	id: string;
	header: string;
	description: string;
	stopIds: string[];
	periods: ActivePeriod[];
	station: string | null;
	deviceType: "Elevator" | "Escalator" | null;
	deviceCode: string | null;
}

export interface Feed {
	timestamp: number; // unix seconds, from the feed header
	alerts: Alert[];
}

export type FetchResult =
	| { ok: true; status: number; bytes: Uint8Array }
	| { ok: false; status: number; error: string };

export async function fetchFeedBytes(): Promise<FetchResult> {
	const response = await fetch(FEED_URL, {
		headers: { "User-Agent": USER_AGENT },
		signal: AbortSignal.timeout(10_000),
	});
	if (!response.ok) {
		return { ok: false, status: response.status, error: `HTTP ${response.status}` };
	}
	// The feed is about 5 KB. Refuse anything far larger instead of buffering it.
	const declared = Number(response.headers.get("content-length"));
	if (declared > MAX_FEED_BYTES) {
		await response.body?.cancel();
		return { ok: false, status: response.status, error: `feed too large: ${declared} bytes` };
	}
	const bytes = new Uint8Array(await response.arrayBuffer());
	if (bytes.length > MAX_FEED_BYTES) {
		return { ok: false, status: response.status, error: `feed too large: ${bytes.length} bytes` };
	}
	return { ok: true, status: response.status, bytes };
}

const MAX_FEED_BYTES = 1_000_000;

export function decodeFeed(bytes: Uint8Array): Feed {
	const message = FeedMessage.decode(bytes);
	if (message.header.incrementality === 1)
		throw new Error("differential feed requires reconciliation");
	const timestamp = toNumber(message.header?.timestamp);
	if (timestamp === null) throw new Error("feed header has no timestamp");

	const alerts: Alert[] = [];
	for (const entity of message.entity) {
		if (!entity.alert) continue;
		const header = pickEnglish(entity.alert.headerText);
		const stopIds = (entity.alert.informedEntity ?? [])
			.map((informed) => informed.stopId)
			.filter((id): id is string => Boolean(id));
		alerts.push({
			id: entity.id,
			header,
			description: pickEnglish(entity.alert.descriptionText),
			stopIds: [...new Set(stopIds)].sort(),
			periods: (entity.alert.activePeriod ?? []).map((period) => ({
				start: toNumber(period.start),
				end: toNumber(period.end),
			})),
			...parseDevice(header),
		});
	}
	return { timestamp, alerts };
}

// Headers look like "Castle Frank: Elevator 5D1L out of service between ...".
const DEVICE_PATTERN = /^\s*([^:]+?)\s*:\s*(Elevator|Escalator)\s+([0-9A-Z]+(?:-[0-9A-Z]+)?)\b/;

export function parseDevice(header: string): Pick<Alert, "station" | "deviceType" | "deviceCode"> {
	const match = DEVICE_PATTERN.exec(header);
	if (!match) return { station: null, deviceType: null, deviceCode: null };
	return {
		station: match[1],
		deviceType: match[2] as "Elevator" | "Escalator",
		deviceCode: match[3],
	};
}

/** An alert with no active period counts as active. */
export function isActive(alert: Alert, at: number): boolean {
	if (alert.periods.length === 0) return true;
	return activePeriod(alert, at) !== undefined;
}

export function activePeriod(alert: Alert, at: number): ActivePeriod | undefined {
	return alert.periods.find(
		(period) =>
			(period.start === null || period.start <= at) && (period.end === null || at < period.end),
	);
}

function pickEnglish(text: transit_realtime.ITranslatedString | null | undefined): string {
	const translations = text?.translation ?? [];
	const english = translations.find((t) => t.language === "en") ?? translations[0];
	return english?.text?.trim() ?? "";
}

// protobufjs returns uint64 fields as numbers or Long objects, and unset fields as 0.
function toNumber(value: number | { toNumber(): number } | null | undefined): number | null {
	if (value === null || value === undefined) return null;
	const n = typeof value === "number" ? value : value.toNumber();
	return n === 0 ? null : n;
}
