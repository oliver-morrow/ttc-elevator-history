/** Text helpers for rendering the record: escaping, Toronto times, durations, alert wording. */

const TIME_ZONE = "America/Toronto";

const dateTime = new Intl.DateTimeFormat("en-GB", {
	timeZone: TIME_ZONE,
	day: "numeric",
	month: "short",
	year: "numeric",
	hour: "2-digit",
	minute: "2-digit",
	hourCycle: "h23",
});
const dateOnly = new Intl.DateTimeFormat("en-GB", {
	timeZone: TIME_ZONE,
	day: "numeric",
	month: "long",
	year: "numeric",
});
const shortDate = new Intl.DateTimeFormat("en-GB", {
	timeZone: TIME_ZONE,
	day: "numeric",
	month: "short",
	year: "numeric",
});
const clock = new Intl.DateTimeFormat("en-GB", {
	timeZone: TIME_ZONE,
	hour: "2-digit",
	minute: "2-digit",
	hourCycle: "h23",
});
const dayLabel = new Intl.DateTimeFormat("en-GB", {
	timeZone: TIME_ZONE,
	weekday: "short",
	day: "numeric",
});
const dayMonth = new Intl.DateTimeFormat("en-GB", {
	timeZone: TIME_ZONE,
	weekday: "short",
	day: "numeric",
	month: "short",
});
const offsetParts = new Intl.DateTimeFormat("en-US", {
	timeZone: TIME_ZONE,
	timeZoneName: "shortOffset",
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
});
const count = new Intl.NumberFormat("en-CA");

export function escapeHtml(text: string): string {
	return text
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
}

/** "22 Nov 2026, 19:29" in Toronto time. */
export function formatDateTime(unixSeconds: number): string {
	return dateTime.format(unixSeconds * 1000);
}

/** "22 November 2026" in Toronto time. */
export function formatDate(unixSeconds: number): string {
	return dateOnly.format(unixSeconds * 1000);
}

/** "31 Dec 2026" in Toronto time. */
export function formatShortDate(unixSeconds: number): string {
	return shortDate.format(unixSeconds * 1000);
}

/** "19:29" in Toronto time. */
export function formatClock(unixSeconds: number): string {
	return clock.format(unixSeconds * 1000);
}

export function formatCount(n: number): string {
	return count.format(n);
}

/** "42 min", "5 h 12 min", "3 days". */
export function formatDuration(seconds: number): string {
	const minutes = Math.max(0, Math.round(seconds / 60));
	if (minutes < 60) return `${minutes} min`;
	const hours = Math.floor(minutes / 60);
	if (hours < 48) return `${hours} h ${minutes % 60} min`;
	const days = Math.floor(hours / 24);
	return `${formatCount(days)} days`;
}

/** "just now", "1 min ago", "3 h ago". */
export function formatAgo(seconds: number): string {
	const minutes = Math.floor(Math.max(0, seconds) / 60);
	if (minutes < 1) return "just now";
	if (minutes < 60) return `${minutes} min ago`;
	return `${formatDuration(seconds)} ago`;
}

export interface AlertWording {
	where: string;
	reason: string | null;
}

// "Castle Frank: Elevator 5D1L out of service between Castle Frank Rd entrance and
// Line 2 platform while we perform maintenance. Elevator is expected to be back ..."
const WORDING =
	/out of service\s+((?:between|from)\s.+?)(?:\s+while we perform maintenance|\s+due to (?:an? )?(.+?))?\.(?:\s|$)/i;

/** Splits an alert header into where the device runs and why it is out. */
export function describeAlert(header: string, station: string | null): AlertWording {
	const match = WORDING.exec(header);
	if (!match) {
		const withoutStation =
			station && header.startsWith(`${station}:`) ? header.slice(station.length + 1) : header;
		return { where: withoutStation.trim(), reason: null };
	}
	const where = match[1].charAt(0).toUpperCase() + match[1].slice(1);
	const reason = /while we perform maintenance/i.test(match[0])
		? "Maintenance"
		: match[2]
			? match[2].charAt(0).toUpperCase() + match[2].slice(1)
			: null;
	return { where, reason };
}

/** "Mon 23 Nov" in Toronto time. */
export function formatDayMonth(unixSeconds: number): string {
	return dayMonth.format(unixSeconds * 1000);
}

/** "Mon 23" in Toronto time. */
export function formatDay(unixSeconds: number): string {
	return dayLabel.format(unixSeconds * 1000);
}

/** Unix seconds of the Toronto midnight that starts the day containing `unixSeconds`. */
export function torontoMidnight(unixSeconds: number): number {
	const parts = Object.fromEntries(
		offsetParts.formatToParts(unixSeconds * 1000).map((p) => [p.type, p.value]),
	);
	const offset = /GMT([+-]\d+)/.exec(parts.timeZoneName ?? "");
	const offsetHours = offset ? Number(offset[1]) : 0;
	const utcMidnight =
		Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / 1000;
	return utcMidnight - offsetHours * 3600;
}

/** Toronto midnight for a civil date. Both annual clock changes occur after midnight. */
export function dayStart(value: string): number | null {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
	const utc = Date.parse(value + "T00:00:00Z");
	if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 10) !== value) return null;
	const parts = offsetParts.formatToParts(utc + 4 * 3600_000);
	const offset = parts.find((p) => p.type === "timeZoneName")?.value ?? "";
	const match = /^GMT(-[45])$/.exec(offset);
	return match ? utc / 1000 - Number(match[1]) * 3600 : null;
}

export function localDay(at: number): string {
	const parts = Object.fromEntries(
		offsetParts.formatToParts(at * 1000).map((p) => [p.type, p.value]),
	);
	return `${parts.year}-${parts.month}-${parts.day}`;
}

export function shiftDay(value: string, days: number): string {
	return new Date(Date.parse(value + "T00:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
}
