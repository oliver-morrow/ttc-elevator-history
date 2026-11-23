import { handleRequest } from "./api.ts";
import { collect } from "./collect.ts";
import { renderAll } from "./render.ts";

/** Both run every minute; each schedule is its own invocation with its own CPU budget. */
export const COLLECT_CRON = "* * * * *";
export const RENDER_CRON = "*/1 * * * *";

export default {
	async scheduled(controller, env) {
		if (controller.cron === RENDER_CRON) {
			const outputs = await renderAll(env, Math.floor(Date.now() / 1000));
			console.log(JSON.stringify({ event: "render", outputs }));
			return;
		}
		const outcome = await collect(env, controller.scheduledTime);
		const line = JSON.stringify({ event: "poll", ...outcome });
		// Unhealthy polls log at error severity so they stand out in Workers Logs.
		if ("healthy" in outcome && !outcome.healthy) console.error(line);
		else console.log(line);
	},

	fetch(request, env) {
		return handleRequest(request, env);
	},
} satisfies ExportedHandler<Env>;
