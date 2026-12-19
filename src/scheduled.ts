import { DiscordApi } from "./discord/api.ts";
import { type DitTickResult, runDitTick } from "./dit/tick.ts";
import type { Env, ScheduledController } from "./env.ts";
import { ledgerRepository } from "./github/ledger-repository.ts";
import type { Fetch } from "./http.ts";
import { type SettleResult, settle } from "./ledger/settle.ts";

/**
 * 毎分の見回り(dit の締め切りと、結果の時刻の知らせ)の Cron の式。wrangler.jsonc の triggers.crons と同じにする。
 * ほかの式(毎月1日の「17 0 1 * *」)は、精算として動かす
 */
export const DIT_TICK_CRON = "* * * * *";

/**
 * Cron Trigger(wrangler.jsonc の triggers.crons)で呼ばれる。式で、何をするかを決める。
 * 失敗したら例外を投げる(Cloudflareのダッシュボードで、その実行が失敗として残る)。
 */
export async function handleScheduled(
	controller: ScheduledController,
	env: Env,
	fetch: Fetch,
): Promise<SettleResult | DitTickResult> {
	return controller.cron === DIT_TICK_CRON
		? handleDitTick(controller, env, fetch)
		: handleMonthlySettlement(controller, env, fetch);
}

/**
 * 毎月1日に、前の月を精算する。
 * 台帳はGitHubから読む。読む前にブランチの最新のコミットを調べ、その版を読むので、
 * 埋め込みのタイトルのリンクは、精算に使った版の台帳を指す。
 */
export async function handleMonthlySettlement(
	controller: ScheduledController,
	env: Env,
	fetch: Fetch,
): Promise<SettleResult> {
	const branch = ledgerRepository(env, fetch);
	const github = branch.atCommit(await branch.headCommitSha());
	try {
		return await settle({
			source: {
				read: async (path) => (await github.getFile(path))?.content ?? null,
				fileUrl: (path) => github.fileUrl(path),
			},
			dryRun: false,
			botToken: env.DISCORD_BOT_TOKEN,
			// 実際に動いた時刻ではなく、予定の時刻で月を決める
			now: new Date(controller.scheduledTime),
			fetch,
			log: (message) => console.log(message),
		});
	} catch (error) {
		console.error(`Settlement failed (cron "${controller.cron}"):`, error);
		throw error;
	}
}

/** 毎分、dit の議題を見回り、締め切りと、結果の時刻の知らせを送る(src/dit/tick.ts) */
export async function handleDitTick(
	controller: ScheduledController,
	env: Env,
	fetch: Fetch,
): Promise<DitTickResult> {
	try {
		return await runDitTick({
			github: ledgerRepository(env, fetch),
			discord: new DiscordApi(fetch, env.DISCORD_BOT_TOKEN),
			guildId: env.DISCORD_GUILD_ID,
			// 予定の時刻(分の頭)で比べる。締め切りが21時0分なら、21時0分の見回りで締め切る
			now: new Date(controller.scheduledTime),
		});
	} catch (error) {
		console.error(`dit tick failed (cron "${controller.cron}"):`, error);
		throw error;
	}
}
