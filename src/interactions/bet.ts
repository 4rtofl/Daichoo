import type {
	APIInteractionResponse,
	APIMessageComponentGuildInteraction,
	APIModalSubmissionComponent,
	APIModalSubmitGuildInteraction,
} from "discord-api-types/v10";
import { ComponentType } from "../discord/constants.ts";
import { AMOUNT_INPUT_ID, betModal, parseBetCustomId } from "../dit/message.ts";
import {
	type BetOutcome,
	DIT_PATH,
	DitError,
	type DitSide,
	MAX_BET,
	placeBet,
} from "../dit/state.ts";
import {
	refreshQuestionMessage,
	shortQuestion,
	updateDitState,
} from "../dit/store.ts";
import { LedgerFormatError } from "../ledger/entries.ts";
import { COMMON_TEXTS, DIT_TEXTS } from "../texts.ts";
import { formatJst, snowflakeToDate } from "../time.ts";
import {
	displayName,
	ephemeral,
	type InteractionContext,
	respondLater,
} from "./context.ts";

/**
 * 議題のメッセージの Yes か No のボタン: 賭ける dit を入れるモーダルを出す。
 * 3秒以内に返事を返すため、ここでは台帳を読まない。締め切りは、モーダルを送ったときに確かめる。
 */
export function handleBetButton(
	interaction: APIMessageComponentGuildInteraction,
): APIInteractionResponse {
	const bet = parseBetCustomId(interaction.data.custom_id);
	if (!bet) {
		return ephemeral(COMMON_TEXTS.unknownCommand);
	}
	return betModal(
		bet.questionId,
		bet.side,
		interaction.message.embeds[0]?.title,
	);
}

/**
 * 賭けのモーダルの送信: ledger/dit.json に賭けを書き、議題のメッセージの賭けた人の一覧を書き換える。
 * 同じ人がもう賭けていたら置き換え、0 dit なら取り消す。締め切りは、モーダルを送った時刻で比べる。
 * 返事は、賭けた本人にだけ見える。
 */
export function handleBetModal(
	context: InteractionContext<APIModalSubmitGuildInteraction>,
): APIInteractionResponse {
	const { interaction, github, discord } = context;
	const bet = parseBetCustomId(interaction.data.custom_id);
	if (!bet) {
		return ephemeral(COMMON_TEXTS.unknownCommand);
	}
	const amount = parseBetAmount(
		findTextInput(interaction.data.components, AMOUNT_INPUT_ID),
	);
	if (amount === null) {
		return ephemeral(DIT_TEXTS.invalidAmount(MAX_BET));
	}
	const user = interaction.member.user;
	const userName = displayName(user, interaction.member.nick) ?? user.id;
	const now = snowflakeToDate(interaction.id);

	return respondLater(
		context,
		{ ephemeral: true },
		async () => {
			let outcome: BetOutcome;
			try {
				outcome = await updateDitState(
					github,
					(state) =>
						placeBet(
							state,
							{
								questionId: bet.questionId,
								userId: user.id,
								userName,
								side: bet.side,
								amount,
								betAt: formatJst(now),
							},
							now,
						),
					(o) =>
						commitMessage(o, {
							userId: user.id,
							userName,
							side: bet.side,
							amount,
							interactionId: interaction.id,
						}),
				);
			} catch (error) {
				if (error instanceof DitError) {
					return error.problem === "notFound"
						? DIT_TEXTS.questionNotFound
						: DIT_TEXTS.betClosed;
				}
				if (error instanceof LedgerFormatError) {
					return DIT_TEXTS.brokenFile(
						DIT_PATH,
						error.message,
						"もう一度ボタンを押してください",
					);
				}
				throw error;
			}
			if (outcome.state !== null) {
				await refreshQuestionMessage(discord, outcome.question, now);
			}
			return replyText(outcome, bet.side, amount);
		},
		DIT_TEXTS.betFailed,
	);
}

/** モーダルに入れた dit を読む。「1,000」や全角の数字も受け付ける。0から上限までの整数でなければnull */
export function parseBetAmount(text: string | undefined): number | null {
	if (text === undefined) {
		return null;
	}
	const digits = text.normalize("NFKC").replace(/[,\s]/g, "");
	if (!/^\d+$/.test(digits)) {
		return null;
	}
	const amount = Number(digits);
	return Number.isSafeInteger(amount) && amount <= MAX_BET ? amount : null;
}

/** モーダルの送信から、custom_idの入力欄の値を探す(Labelに入れたものも、古い形のAction Rowのものも読む) */
function findTextInput(
	components: readonly APIModalSubmissionComponent[],
	customId: string,
): string | undefined {
	for (const component of components) {
		const inputs =
			component.type === ComponentType.Label
				? [component.component]
				: component.type === ComponentType.ActionRow
					? component.components
					: [];
		for (const input of inputs) {
			if (
				input.type === ComponentType.TextInput &&
				input.custom_id === customId
			) {
				return input.value;
			}
		}
	}
	return undefined;
}

function replyText(outcome: BetOutcome, side: DitSide, amount: number): string {
	const { question, previous } = outcome;
	if (amount === 0) {
		return previous === null
			? DIT_TEXTS.notBetting(question.question)
			: DIT_TEXTS.cancelled(question.question, previous);
	}
	if (outcome.state === null) {
		return DIT_TEXTS.unchanged(question.question);
	}
	return previous === null
		? DIT_TEXTS.placed(question.question, side, amount)
		: DIT_TEXTS.changed(question.question, previous, side, amount);
}

/** 賭けのコミットメッセージ。1行目で中身が分かるようにし、IDは本文に書く */
function commitMessage(
	outcome: BetOutcome,
	bet: {
		userId: string;
		userName: string;
		side: DitSide;
		amount: number;
		interactionId: string;
	},
): string {
	const question = shortQuestion(outcome.question.question);
	const { previous } = outcome;
	return [
		bet.amount === 0
			? `dit: ${bet.userName} が「${question}」の賭けを取り消す`
			: `dit: ${bet.userName} が「${question}」の ${DIT_TEXTS.side(bet.side)} に ${bet.amount} dit 賭ける`,
		"",
		`user: ${bet.userId}`,
		...(previous ? [`previous: ${previous.side} ${previous.amount}`] : []),
		`question: ${outcome.question.id}`,
		`interaction: ${bet.interactionId}`,
	].join("\n");
}
