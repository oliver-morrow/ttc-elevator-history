import { renderPage } from "./page.ts";
import { loadPageData } from "./page-data.ts";

// The page runs no scripts and loads only its own fonts, so the policy can be strict.
const SECURITY_HEADERS: Record<string, string> = {
	"content-security-policy":
		"default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
	"x-content-type-options": "nosniff",
	"referrer-policy": "strict-origin-when-cross-origin",
	"permissions-policy": "camera=(), microphone=(), geolocation=()",
};

export async function handleRequest(request: Request, env: Env): Promise<Response> {
	const response = await route(request, env);
	for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value);
	return response;
}

async function route(request: Request, env: Env): Promise<Response> {
	if (request.method !== "GET") return new Response("Method not allowed", { status: 405 });
	const url = new URL(request.url);
	switch (url.pathname) {
		case "/":
			return new Response(renderPage(await loadPageData(env, Math.floor(Date.now() / 1000))), {
				headers: {
					"content-type": "text/html; charset=utf-8",
					"cache-control": "public, max-age=30",
				},
			});
		case "/api/status":
			return json(await status(env));
		case "/api/outages/open":
			return json(await openOutages(env));
		case "/api/outages/recent":
			return json(await recentOutages(env, url));
		default:
			return new Response("Not found", { status: 404 });
	}
}

async function status(env: Env) {
	const dayAgo = Math.floor(Date.now() / 1000) - 86_400;
	return env.DB.prepare(
		`SELECT
		   (SELECT MAX(polled_at) FROM polls) AS last_poll,
		   (SELECT MAX(polled_at) FROM polls WHERE healthy = 1) AS last_healthy_poll,
		   (SELECT COUNT(*) FROM polls WHERE polled_at >= ?1) AS polls_24h,
		   (SELECT COUNT(*) FROM polls WHERE healthy = 1 AND polled_at >= ?1) AS healthy_polls_24h,
		   (SELECT COUNT(*) FROM outages WHERE observed_end IS NULL) AS open_outages`,
	)
		.bind(dayAgo)
		.first();
}

async function openOutages(env: Env) {
	const { results } = await env.DB.prepare(
		`SELECT ${OUTAGE_COLUMNS} FROM outages WHERE observed_end IS NULL ORDER BY station, device_code`,
	).all();
	return results;
}

async function recentOutages(env: Env, url: URL) {
	const days = Math.min(Math.max(Number(url.searchParams.get("days")) || 7, 1), 31);
	const since = Math.floor(Date.now() / 1000) - days * 86_400;
	const { results } = await env.DB.prepare(
		`SELECT ${OUTAGE_COLUMNS} FROM outages
		 WHERE observed_end IS NULL OR observed_end >= ?1
		 ORDER BY observed_start DESC LIMIT 1000`,
	)
		.bind(since)
		.all();
	return results;
}

const OUTAGE_COLUMNS = `id, alert_id, station, device_type, device_code, header, reported_start, reported_end,
  observed_start, observed_end, uncertain`;

function json(body: unknown): Response {
	return Response.json(body, {
		headers: { "cache-control": "public, max-age=30", "access-control-allow-origin": "*" },
	});
}
