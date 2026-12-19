import { type DiscordApi, DiscordApiError } from "../discord/api.ts";
import type { GitHubContents } from "../github/contents.ts";
import { DIT_TEXTS, messageUrl } from "../texts.ts";
import { formatJst } from "../time.ts";
import {
	claimDue,
	type DitQuestion,
	type DueOutcome,
	releaseReminders,
} from "./state.ts";
import {
	readDitState,
	refreshQuestionMessage,
	shortQuestion,
	updateDitState,
} from "./store.ts";

/*
 * 毎分の見回り(Cron Trigger。src/scheduled.ts から呼ぶ)。ledger/dit.json を読み、
 * - 締め切りを過ぎた議題のメッセージを、ボタンを押せない形に書き換える
 * - 結果の時刻になった議題を出した人に、メンションを付けて、/setr で結果を入れるよう知らせる
 * どちらも、先に ledger/dit.json に処理した時刻を書いてから行うので、見回りが重なっても、二重には送らない。
 */

export interface DitTickOptions {
	github: GitHubContents;
	discord: DiscordApi;
	/** 議題のメッセージへのリンクに使う、DiscordのサーバーのID */
	guildId: string;
	now: Date;
}

export interface DitTickResult {
	closed: string[];
	reminded: string[];
}

export async function runDitTick(
	options: DitTickOptions,
): Promise<DitTickResult> {
	const { github, discord, guildId, now } = options;
	const stamp = formatJst(now);
	// ほとんどの見回りでは何もしないので、まず読むだけで確かめる
	if (claimDue(await readDitState(github), now, stamp).state === null) {
		return { closed: [], reminded: [] };
	}
	const due = await updateDitState(
		github,
		(state) => claimDue(state, now, stamp),
		tickCommitMessage,
	);
	if (due.state === null) {
		// ほかの見回りが、先に処理した
		return { closed: [], reminded: [] };
	}

	for (const question of due.toClose) {
		await refreshQuestionMessage(discord, question, now);
	}
	const retry: string[] = [];
	const reminded: string[] = [];
	for (const question of due.toRemind) {
		try {
			await discord.createMessage(question.channelId, {
				content: DIT_TEXTS.reminder(
					question.authorId,
					question.question,
					messageUrl(guildId, question.channelId, question.messageId),
				),
				// 議題を出した人にだけ、通知を届ける
				allowed_mentions: { users: [question.authorId] },
			});
			reminded.push(question.id);
		} catch (error) {
			console.error(
				`Failed to remind the result of the dit question ${question.id}:`,
				error,
			);
			// 403・404: Botがそのチャンネルに送れない。やり直しても送れないので、あきらめる。
			// それ以外(Discordの不調など)は、次の見回りで送り直す
			if (
				!(
					error instanceof DiscordApiError &&
					(error.status === 403 || error.status === 404)
				)
			) {
				retry.push(question.id);
			}
		}
	}
	if (retry.length > 0) {
		await updateDitState(
			github,
			(state) => ({ state: releaseReminders(state, retry, stamp) }),
			() =>
				`dit: 送れなかった結果の知らせを、次の見回りで送り直す\n\nquestions: ${retry.join(", ")}`,
		);
	}
	return { closed: due.toClose.map((q) => q.id), reminded };
}

function tickCommitMessage(due: DueOutcome): string {
	const titles = (questions: readonly DitQuestion[]) =>
		questions.map((q) => `「${shortQuestion(q.question)}」`).join("、");
	const parts = [
		...(due.toClose.length > 0
			? [`${titles(due.toClose)}の賭けを締め切る`]
			: []),
		...(due.toRemind.length > 0
			? [`${titles(due.toRemind)}の結果の時刻を知らせる`]
			: []),
	];
	return [
		`dit: ${parts.join("。")}`,
		"",
		...due.toClose.map((q) => `closed: ${q.id}`),
		...due.toRemind.map((q) => `reminded: ${q.id}`),
	].join("\n");
}
