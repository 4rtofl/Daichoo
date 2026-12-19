import type { Env, ScheduledController, WorkerContext } from "./env.ts";
import { defaultFetch } from "./http.ts";
import { handleInteractionRequest } from "./interactions/handler.ts";
import { handleScheduled } from "./scheduled.ts";

/**
 * Workerのエントリポイント。DiscordのDeveloper Portalの「Interactions Endpoint URL」に、
 * このWorkerの /interactions のURLを設定する。
 * Cron Trigger(wrangler.jsonc の triggers.crons)で、毎月1日に前の月を精算し、毎分 dit の議題を見回る。
 */
export default {
	async fetch(
		request: Request,
		env: Env,
		ctx: WorkerContext,
	): Promise<Response> {
		const url = new URL(request.url);
		if (url.pathname === "/interactions" && request.method === "POST") {
			return handleInteractionRequest(request, env, ctx, defaultFetch);
		}
		return new Response("Not Found", { status: 404 });
	},
	async scheduled(
		controller: ScheduledController,
		env: Env,
		_ctx: WorkerContext,
	): Promise<void> {
		await handleScheduled(controller, env, defaultFetch);
	},
};
