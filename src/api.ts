import { archiveRoute } from "./archive.ts";
import { LICENCE_URL } from "./layout.ts";
import { freshen } from "./page.ts";
import { RENDERED_PATHS, type RenderedPath, renderAll } from "./render.ts";

// The page runs no scripts and loads only its own fonts, so the policy can be strict.
const SECURITY_HEADERS: Record<string, string> = {
	"content-security-policy":
		"default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
	"x-content-type-options": "nosniff",
	"referrer-policy": "strict-origin-when-cross-origin",
	"permissions-policy": "camera=(), microphone=(), geolocation=()",
};

interface Stored {
	body: string;
	content_type: string;
	rendered_at: number;
	last_healthy_poll: number | null;
}

export async function handleRequest(request: Request, env: Env): Promise<Response> {
	const response = await route(request, env);
	for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value);
	response.headers.set("Link", `<${LICENCE_URL}>; rel="license"`);
	return response;
}

async function route(request: Request, env: Env): Promise<Response> {
	if (request.method !== "GET") return new Response("Method not allowed", { status: 405 });
	const url = new URL(request.url);
	const path = url.pathname;
	if (!isRenderedPath(path)) return archiveRoute(url, env.DB);

	// The homepage and legacy JSON responses each use one stored row. Visitors never
	// trigger the heavier queries, so traffic can't use up the collector's daily D1 reads.
	const now = Math.floor(Date.now() / 1000);
	let stored = await read(env, path);
	if (stored === null) {
		// Only before the first render, for example right after a fresh deploy.
		await renderAll(env, now);
		stored = await read(env, path);
	}
	if (stored === null) return new Response("Not rendered yet", { status: 503 });

	const body =
		path === "/"
			? freshen(stored.body, stored.last_healthy_poll, stored.rendered_at, now)
			: stored.body;
	const headers: Record<string, string> = {
		"content-type": stored.content_type,
		"cache-control": "public, max-age=30",
	};
	if (path.startsWith("/api/")) {
		headers["access-control-allow-origin"] = "*";
		headers["access-control-expose-headers"] = "Last-Modified, X-Last-Healthy-Reading, Link";
		headers["last-modified"] = new Date(stored.rendered_at * 1000).toUTCString();
		if (stored.last_healthy_poll !== null)
			headers["x-last-healthy-reading"] = new Date(stored.last_healthy_poll * 1000).toISOString();
	}
	return new Response(body, { headers });
}

function read(env: Env, path: RenderedPath): Promise<Stored | null> {
	return env.DB.prepare(
		`SELECT body, content_type, rendered_at, last_healthy_poll FROM rendered WHERE path = ?1`,
	)
		.bind(path)
		.first<Stored>();
}

function isRenderedPath(path: string): path is RenderedPath {
	return (RENDERED_PATHS as readonly string[]).includes(path);
}
