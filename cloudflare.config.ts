import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "ttc-elevator-history",
		compatibilityDate: "2026-11-17",
		entrypoint,
		// Workers Logs and Traces: lets you check CPU time per poll against the 10 ms
		// free-plan limit. Traces need their own flag; the top-level one doesn't cover them.
		observability: { enabled: true, traces: { enabled: true } },
		// Poll the TTC accessibility feed once a minute (cron runs in UTC).
		triggers: [triggers.scheduled({ schedule: "* * * * *" })],
		env: {
			DB: bindings.d1({ name: "ttc-elevator-history", id: "a9586da5-e17d-468b-a166-69c7c0f2d4fd" }),
			// No ID yet: `cf deploy` creates the bucket the first time.
			SNAPSHOTS: bindings.r2({ name: "ttc-elevator-history-snapshots" }),
		},
	},
});
