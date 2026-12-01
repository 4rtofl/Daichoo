import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Fetch } from "../src/http.ts";
import { type SettleResult, settle } from "../src/ledger/settle.ts";

/*
 * 手元の台帳(ledger/)のファイルで精算する(scripts/settle.ts から呼ぶ)。テストできるよう、入出力は引数で受け取る。
 * 毎月1日の精算は、Worker(src/scheduled.ts)がGitHubの台帳で行う。中身は同じ src/ledger/settle.ts を使う。
 */

export interface SettleFilesOptions {
	/** リポジトリのルート(ledger/ があるフォルダ) */
	rootDir: string;
	/** 精算する月(「2026-10」の形)。省略すると、nowの前の月(日本時間) */
	month?: string;
	/** trueなら、Discordには送らず、送る内容をログに出すだけにする */
	dryRun: boolean;
	/** Botのトークン(送るときに要る) */
	botToken?: string;
	/** GitHubでファイルを開くURLの、パスの手前までの部分(例: https://github.com/4rtofl/Daichoo/blob/<コミット>) */
	blobBaseUrl?: string;
	now: Date;
	fetch: Fetch;
	log: (message: string) => void;
}

export function settleFiles(
	options: SettleFilesOptions,
): Promise<SettleResult> {
	const { rootDir, blobBaseUrl, ...rest } = options;
	return settle({
		...rest,
		source: {
			read: async (path) => {
				const file = join(rootDir, path);
				return existsSync(file) ? readFileSync(file, "utf8") : null;
			},
			fileUrl: (path) => (blobBaseUrl ? `${blobBaseUrl}/${path}` : undefined),
		},
	});
}
