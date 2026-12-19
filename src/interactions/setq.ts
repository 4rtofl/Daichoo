import type { APIInteractionResponse, APIMessage } from "discord-api-types/v10";
import { DiscordApiError } from "../discord/api.ts";
import { questionMessage } from "../dit/message.ts";
import {
	addQuestion,
	DIT_PATH,
	type DitQuestion,
	findQuestion,
	MAX_QUESTION_LENGTH,
} from "../dit/state.ts";
import {
	deleteMessageQuietly,
	shortQuestion,
	updateDitState,
} from "../dit/store.ts";
import { LedgerFormatError } from "../ledger/entries.ts";
import { COMMON_TEXTS, DIT_TEXTS, messageUrl } from "../texts.ts";
import { formatJst, parseJstDateTime, snowflakeToDate } from "../time.ts";
import { SETQ } from "./commands.ts";
import {
	type CommandContext,
	displayName,
	ephemeral,
	findOption,
	respondLater,
} from "./context.ts";

/** 日時を入れられる先の上限。年の打ち間違い(2062年など)を、そのまま受け付けないため */
const MAX_HORIZON_MS = 366 * 24 * 60 * 60 * 1000;

/**
 * /setq: Yes か No で答えが出る議題を出す。コマンドを実行したチャンネルに、Botが議題のメッセージ
 * (埋め込みと、Yes と No のボタン)を送り、ledger/dit.json に議題を書く。
 * メッセージを先に送るのは、Botがそのチャンネルに送れるかを確かめるため(結果の時刻の知らせも、Botが送る)。
 * 送れなかったら、議題は書かない。返事は、実行した本人にだけ見える。
 */
export function handleSetq(context: CommandContext): APIInteractionResponse {
	const { interaction, github, discord } = context;
	const author = interaction.member.user;
	const text = findOption(interaction, SETQ.question);
	const deadlineText = findOption(interaction, SETQ.deadline);
	const resultAtText = findOption(interaction, SETQ.resultAt);
	if (
		typeof text !== "string" ||
		typeof deadlineText !== "string" ||
		typeof resultAtText !== "string"
	) {
		return ephemeral(COMMON_TEXTS.invalidOptions);
	}
	const questionText = text
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, MAX_QUESTION_LENGTH);
	if (questionText === "") {
		return ephemeral(DIT_TEXTS.emptyQuestion);
	}
	const now = snowflakeToDate(interaction.id);
	const deadline = parseJstDateTime(deadlineText, now);
	if (deadline === null) {
		return ephemeral(DIT_TEXTS.invalidDateTime(DIT_TEXTS.deadlineLabel));
	}
	const resultAt = parseJstDateTime(resultAtText, now);
	if (resultAt === null) {
		return ephemeral(DIT_TEXTS.invalidDateTime(DIT_TEXTS.resultAtLabel));
	}
	if (deadline <= now) {
		return ephemeral(DIT_TEXTS.deadlinePassed);
	}
	if (resultAt < deadline) {
		return ephemeral(DIT_TEXTS.resultBeforeDeadline);
	}
	if (resultAt.getTime() - now.getTime() > MAX_HORIZON_MS) {
		return ephemeral(DIT_TEXTS.tooFar);
	}
	const channelId = interaction.channel_id ?? interaction.channel?.id;
	if (!channelId) {
		return ephemeral(DIT_TEXTS.noChannel);
	}

	const question: DitQuestion = {
		id: interaction.id,
		question: questionText,
		authorId: author.id,
		authorName: displayName(author, interaction.member.nick) ?? author.id,
		createdAt: formatJst(now),
		betDeadline: formatJst(deadline),
		resultAt: formatJst(resultAt),
		channelId,
		messageId: "",
		bets: [],
		closedAt: null,
		remindedAt: null,
		result: null,
		resolvedAt: null,
		paidAt: null,
	};

	return respondLater(
		context,
		{ ephemeral: true },
		async () => {
			let posted: APIMessage;
			try {
				posted = await discord.createMessage(
					channelId,
					questionMessage(question, now),
				);
			} catch (error) {
				// 403: 見る権限か送る権限がない。404: Botからチャンネルが見えない
				if (
					error instanceof DiscordApiError &&
					(error.status === 403 || error.status === 404)
				) {
					return DIT_TEXTS.notWritable;
				}
				throw error;
			}
			// 埋め込みリンクの権限がないと、埋め込みが外れたメッセージになる
			if (posted.embeds.length === 0) {
				await deleteMessageQuietly(discord, posted);
				return DIT_TEXTS.notWritable;
			}

			const saved: DitQuestion = { ...question, messageId: posted.id };
			let messageId = posted.id;
			try {
				const outcome = await updateDitState(
					github,
					(state) => ({
						state: addQuestion(state, saved),
						existing: findQuestion(state, saved.id),
					}),
					() => commitMessage(saved),
				);
				if (outcome.state === null) {
					// 同じコマンドが二重に届いた。議題は先に届いたほうのメッセージに付いているので、こちらは消す
					await deleteMessageQuietly(discord, posted);
					messageId = outcome.existing?.messageId ?? posted.id;
				}
			} catch (error) {
				// 保存できなかったので、ボタンを押しても賭けられないメッセージは消す
				await deleteMessageQuietly(discord, posted);
				if (error instanceof LedgerFormatError) {
					return DIT_TEXTS.brokenFile(
						DIT_PATH,
						error.message,
						"もう一度 /setq を実行してください",
					);
				}
				throw error;
			}
			return DIT_TEXTS.created(
				messageUrl(interaction.guild_id, channelId, messageId),
			);
		},
		DIT_TEXTS.setqFailed,
	);
}

/** 議題のコミットメッセージ。1行目で中身が分かるようにし、IDは本文に書く */
function commitMessage(question: DitQuestion): string {
	return [
		`dit: 議題「${shortQuestion(question.question)}」(${question.authorName})`,
		"",
		`question: ${question.question}`,
		`author: ${question.authorId}`,
		`bet deadline: ${question.betDeadline}`,
		`result at: ${question.resultAt}`,
		`interaction: ${question.id}`,
	].join("\n");
}
