import { handleRequest } from "./api.ts";
import { collect } from "./collect.ts";

export default {
	async scheduled(controller, env) {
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
