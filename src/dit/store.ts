import type { APIMessage } from "discord-api-types/v10";
import type { DiscordApi } from "../discord/api.ts";
import type { GitHubContents } from "../github/contents.ts";
import { questionMessage } from "./message.ts";
import {
	DIT_PATH,
	type DitQuestion,
	type DitState,
	formatDitState,
	parseDitState,
} from "./state.ts";

/*
 * ledger/dit.json の読み書きと、議題のメッセージの書き換え。
 */

/** ledger/dit.json を読む。ファイルがなければ、議題のない状態にする */
export async function readDitState(github: GitHubContents): Promise<DitState> {
	const file = await github.getFile(DIT_PATH);
	return parseDitState(file?.content ?? null);
}

/**
 * ledger/dit.json を、applyで書き換える。applyには読んだ中身を渡し、書き換えた状態(変えないならnull)を返してもらう。
 * 別の書き換えとぶつかったら、読み直してapplyを呼び直すので、返すのは、最後に読んだ中身でapplyが返したもの。
 * コミットメッセージは、applyが返したものから作る。
 */
export async function updateDitState<T extends { state: DitState | null }>(
	github: GitHubContents,
	apply: (state: DitState) => T,
	message: (outcome: T) => string,
): Promise<T> {
	const last: { outcome?: T } = {};
	await github.updateFile(
		DIT_PATH,
		() => {
			if (last.outcome === undefined) {
				throw new Error("コミットメッセージを、書き換える前に作ろうとしました");
			}
			return message(last.outcome);
		},
		(current) => {
			const outcome = apply(parseDitState(current));
			last.outcome = outcome;
			return outcome.state === null ? null : formatDitState(outcome.state);
		},
	);
	if (last.outcome === undefined) {
		throw new Error(`${DIT_PATH} を読めませんでした`);
	}
	return last.outcome;
}

/**
 * 議題のメッセージを、今の中身で書き換える。書き換えられなくても(メッセージが消された、など)、
 * 記録は済んでいるので、ログに残すだけにする
 */
export async function refreshQuestionMessage(
	discord: DiscordApi,
	question: DitQuestion,
	now: Date,
): Promise<void> {
	try {
		await discord.editMessage(
			question.channelId,
			question.messageId,
			questionMessage(question, now),
		);
	} catch (error) {
		console.error(
			`Failed to edit the dit question message ${question.messageId}:`,
			error,
		);
	}
}

/** メッセージを消す。消せなくても、ログに残すだけにする */
export async function deleteMessageQuietly(
	discord: DiscordApi,
	message: Pick<APIMessage, "channel_id" | "id">,
): Promise<void> {
	try {
		await discord.deleteMessage(message.channel_id, message.id);
	} catch (error) {
		console.error(`Failed to delete the message ${message.id}:`, error);
	}
}

/** コミットメッセージの1行目に入れる、議題の文。長ければ切る */
export function shortQuestion(question: string): string {
	return question.length > 40 ? `${question.slice(0, 39)}…` : question;
}
