import type {
	APIActionRowComponent,
	APIButtonComponent,
	APIEmbed,
	APIEmbedField,
	APIModalInteractionResponse,
} from "discord-api-types/v10";
import {
	ButtonStyle,
	ComponentType,
	InteractionResponseType,
	TextInputStyle,
} from "../discord/constants.ts";
import { EMBED_COLOR } from "../ledger/report.ts";
import { DIT_TEXTS, type PayoutSummary } from "../texts.ts";
import {
	computePayout,
	type DitBet,
	type DitQuestion,
	type DitSide,
	MAX_BET,
	questionStatus,
} from "./state.ts";

/*
 * 議題のメッセージ(埋め込みと、Yes と No のボタン)と、賭ける dit を入れるモーダル。
 * 議題のメッセージは、Botがチャンネルに送り、賭けや締め切り、結果のたびに、ledger/dit.json の中身で書き換える。
 */

/** 締め切った議題と、結果の出た議題の埋め込みの色(灰色)。賭けられる議題は、精算と同じ緑にする */
const CLOSED_COLOR = 0x718096;

/** Fieldの値の長さの上限(Discordの上限は1024文字)。超える分は「ほか N人」とまとめる */
const FIELD_VALUE_LIMIT = 1000;

/** ボタンとモーダルのcustom_idの頭。ほかのボタンができても、見分けられるようにする */
const BET_PREFIX = "dit:bet";

/** モーダルの、賭ける dit を入れる欄のcustom_id */
export const AMOUNT_INPUT_ID = "amount";

/** 議題のボタンとモーダルのcustom_id。例「dit:bet:1577…:yes」 */
export function betCustomId(questionId: string, side: DitSide): string {
	return `${BET_PREFIX}:${questionId}:${side}`;
}

/** betCustomId で作ったcustom_idを読む。違う形ならnull */
export function parseBetCustomId(
	customId: string,
): { questionId: string; side: DitSide } | null {
	const match = /^dit:bet:(\d+):(yes|no)$/.exec(customId);
	if (!match?.[1] || !match[2]) {
		return null;
	}
	return { questionId: match[1], side: match[2] as DitSide };
}

/** 議題のメッセージの中身。nowで、賭けられるか、締め切ったかを決める */
export function questionMessage(
	question: DitQuestion,
	now: Date,
): {
	embeds: APIEmbed[];
	components: APIActionRowComponent<APIButtonComponent>[];
	allowed_mentions: { parse: [] };
} {
	const status = questionStatus(question, now);
	const summary =
		question.result === null ? null : payoutSummary(question, question.result);
	const description =
		summary !== null
			? DIT_TEXTS.resolvedDescription(summary)
			: status === "closed"
				? DIT_TEXTS.closedDescription(
						question.authorId,
						new Date(question.resultAt),
					)
				: DIT_TEXTS.openDescription(question.authorId);
	const deadline = new Date(question.betDeadline);
	const resultAt = new Date(question.resultAt);
	return {
		embeds: [
			{
				title: question.question,
				description,
				color: status === "open" ? EMBED_COLOR : CLOSED_COLOR,
				fields: [
					{
						name: DIT_TEXTS.deadlineLabel,
						value: DIT_TEXTS.timeValue(deadline),
						inline: true,
					},
					{
						name: DIT_TEXTS.resultAtLabel,
						value: DIT_TEXTS.timeValue(resultAt),
						inline: true,
					},
					sideField(question, "yes"),
					sideField(question, "no"),
				],
				footer: { text: DIT_TEXTS.footer },
			},
		],
		components: [
			{
				type: ComponentType.ActionRow,
				components: (["yes", "no"] as const).map((side) => ({
					type: ComponentType.Button,
					style: side === "yes" ? ButtonStyle.Success : ButtonStyle.Danger,
					label: DIT_TEXTS.side(side),
					custom_id: betCustomId(question.id, side),
					disabled: status !== "open",
				})),
			},
		],
		// 埋め込みの中のメンションは通知されないが、念のため、誰にも通知しないと明示する
		allowed_mentions: { parse: [] },
	};
}

/** 結果の出た議題の、配当の説明に使う数。受け取る人は、受け取る dit の多い順に並べる */
export function payoutSummary(
	question: DitQuestion,
	result: DitSide,
): PayoutSummary {
	const payout = computePayout({ ...question, result });
	return {
		result,
		winnerCount: payout.winners.length,
		loserCount: payout.losers.length,
		totalLost: payout.totalLost,
		// やり取りがなければ、受け取る人はいない
		gains:
			payout.flows.length === 0
				? []
				: payout.winners
						.map((w) => ({
							userId: w.userId,
							amount: payout.gains.get(w.userId) ?? 0,
						}))
						.sort((a, b) => b.amount - a.amount),
	};
}

/** 賭ける dit を入れるモーダル。questionTextがあれば(ボタンのメッセージの埋め込みから取る)、上に議題を出す */
export function betModal(
	questionId: string,
	side: DitSide,
	questionText: string | undefined,
): APIModalInteractionResponse {
	return {
		type: InteractionResponseType.Modal,
		data: {
			custom_id: betCustomId(questionId, side),
			title: DIT_TEXTS.modalTitle(side),
			components: [
				...(questionText
					? [
							{
								type: ComponentType.TextDisplay,
								content: `**${questionText}**`,
							},
						]
					: []),
				{
					type: ComponentType.Label,
					label: DIT_TEXTS.amountLabel,
					description: DIT_TEXTS.amountDescription(MAX_BET),
					component: {
						type: ComponentType.TextInput,
						custom_id: AMOUNT_INPUT_ID,
						style: TextInputStyle.Short,
						placeholder: DIT_TEXTS.amountPlaceholder,
						required: true,
						min_length: 1,
						max_length: 12,
					},
				},
			],
		},
	};
}

/** Yes か No に賭けた人の一覧のField。結果が出ていれば、勝ち負けと、増えた(減った) dit も書く */
function sideField(question: DitQuestion, side: DitSide): APIEmbedField {
	const bets = question.bets
		.filter((b) => b.side === side)
		.sort((a, b) => b.amount - a.amount || a.betAt.localeCompare(b.betAt));
	const total = bets.reduce((sum, b) => sum + b.amount, 0);
	const won = question.result === null ? undefined : question.result === side;
	const payout = question.result === null ? null : computePayout(question);
	const line = (bet: DitBet) => {
		if (payout === null || payout.flows.length === 0) {
			return DIT_TEXTS.betLine(bet.userId, bet.amount);
		}
		const change = won
			? DIT_TEXTS.gain(payout.gains.get(bet.userId) ?? 0)
			: DIT_TEXTS.loss(bet.amount);
		return DIT_TEXTS.resolvedBetLine(bet.userId, bet.amount, change);
	};
	return {
		name: DIT_TEXTS.sideField(side, bets.length, total, won),
		value: bets.length === 0 ? DIT_TEXTS.noBets : joinLines(bets.map(line)),
		inline: false,
	};
}

/** 行をつなぐ。Fieldの上限を超えるなら、入らない分を「ほか N人」とまとめる */
function joinLines(lines: readonly string[]): string {
	let value = "";
	for (const [index, line] of lines.entries()) {
		const next = value === "" ? line : `${value}\n${line}`;
		const rest = lines.length - index;
		if (next.length + DIT_TEXTS.moreBets(rest).length + 1 > FIELD_VALUE_LIMIT) {
			return `${value}\n${DIT_TEXTS.moreBets(rest)}`;
		}
		value = next;
	}
	return value;
}
