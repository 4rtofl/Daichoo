import type { Env, ScheduledController } from "./env.ts";
import { ledgerRepository } from "./github/ledger-repository.ts";
import type { Fetch } from "./http.ts";
import { type SettleResult, settle } from "./ledger/settle.ts";

/**
 * Cron Trigger(wrangler.jsonc の triggers.crons)で、毎月1日に前の月を精算する。
 * 台帳はGitHubから読む。読む前にブランチの最新のコミットを調べ、その版を読むので、
 * 埋め込みのタイトルのリンクは、精算に使った版の台帳を指す。
 * 失敗したら例外を投げる(Cloudflareのダッシュボードで、その実行が失敗として残る)。
 */
export async function handleScheduled(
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
