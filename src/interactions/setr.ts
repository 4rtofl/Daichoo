import type {
	APIApplicationCommandAutocompleteGuildInteraction,
	APIApplicationCommandOptionChoice,
	APIInteractionResponse,
} from "discord-api-types/v10";
import type { DiscordApi } from "../discord/api.ts";
import { InteractionResponseType } from "../discord/constants.ts";
import { payoutSummary } from "../dit/message.ts";
import {
	computePayout,
	DIT_PATH,
	DitError,
	type DitQuestion,
	type DitSide,
	type DitState,
	markPaid,
	payoutEntries,
	resolvableQuestions,
	resolveQuestion,
} from "../dit/state.ts";
import {
	readDitState,
	refreshQuestionMessage,
	shortQuestion,
	updateDitState,
} from "../dit/store.ts";
import type { GitHubContents } from "../github/contents.ts";
import {
	appendEntries,
	LedgerFormatError,
	ledgerPath,
} from "../ledger/entries.ts";
import { COMMON_TEXTS, DIT_TEXTS, messageUrl } from "../texts.ts";
import { formatJst, monthOf, snowflakeToDate } from "../time.ts";
import { MAX_MEMO_LENGTH, SETR } from "./commands.ts";
import {
	type CommandContext,
	ephemeral,
	findOption,
	respondLater,
} from "./context.ts";

/** オートコンプリートで出せる候補の数(Discordの上限) */
const MAX_CHOICES = 25;

/** 候補の名前の長さの上限(Discordの上限) */
const CHOICE_NAME_LIMIT = 100;

/**
 * /setr: 自分が出した議題の結果を入れ、負けた側が賭けた dit を、勝った人に、賭けた dit に比例して分ける。
 * 1. ledger/dit.json の議題に結果を書く
 * 2. 配当を、結果を入れた月の台帳(ledger/2026-12.tsv など)に書く(src/dit/state.ts の payoutEntries)
 * 3. 配当を書いたことを ledger/dit.json に書き、議題のメッセージを書き換えて、議題のチャンネルに結果を知らせる
 * 2で失敗しても、同じ結果で /setr を実行し直せば、2から続ける(同じ配当を二重には書かない)。
 * 返事は、実行した本人にだけ見える(結果の知らせは、議題のチャンネルの全員に見える)。
 */
export function handleSetr(context: CommandContext): APIInteractionResponse {
	const { interaction, github, discord } = context;
	const option = findOption(interaction, SETR.result);
	const result: DitSide | null =
		option === SETR.yes ? "yes" : option === SETR.no ? "no" : null;
	if (result === null) {
		return ephemeral(COMMON_TEXTS.invalidOptions);
	}
	const questionOption = findOption(interaction, SETR.question);
	const query = typeof questionOption === "string" ? questionOption.trim() : "";
	const user = interaction.member.user;
	const now = snowflakeToDate(interaction.id);
	const stamp = formatJst(now);

	return respondLater(
		context,
		{ ephemeral: true },
		async () => {
			let question: DitQuestion;
			let resolvedNow: boolean;
			try {
				const chosen = chooseQuestion(
					await readDitState(github),
					user.id,
					now,
					query,
				);
				if (typeof chosen === "string") {
					return chosen;
				}
				const outcome = await updateDitState(
					github,
					(state) =>
						resolveQuestion(
							state,
							{
								questionId: chosen.id,
								userId: user.id,
								result,
								resolvedAt: stamp,
							},
							now,
						),
					(o) => resolveCommitMessage(o.question, result),
				);
				question = outcome.question;
				resolvedNow = outcome.state !== null;
			} catch (error) {
				if (error instanceof DitError) {
					return problemText(error);
				}
				if (error instanceof LedgerFormatError) {
					return DIT_TEXTS.brokenFile(
						DIT_PATH,
						error.message,
						"もう一度 /setr を実行してください",
					);
				}
				throw error;
			}

			// 結果を入れた時刻の月の台帳に書く。やり直したときも、同じ月のファイルに書くので、二重にならない
			const resolvedAt = new Date(question.resolvedAt ?? stamp);
			const month = monthOf(resolvedAt);
			let paidNow = false;
			if (question.paidAt === null) {
				const path = ledgerPath(month);
				const entries = payoutEntries(question, MAX_MEMO_LENGTH);
				try {
					if (entries.length > 0) {
						await github.updateFile(
							path,
							payoutCommitMessage(question),
							(current) => appendEntries(current, entries),
						);
					}
				} catch (error) {
					if (error instanceof LedgerFormatError) {
						return DIT_TEXTS.payoutBrokenLedger(path, error.message);
					}
					throw error;
				}
				const paid = await updateDitState(
					github,
					(state) => markPaid(state, question.id, stamp),
					(o) =>
						`dit: 「${shortQuestion(o.question.question)}」の配当を台帳に書いた\n\nquestion: ${o.question.id}`,
				);
				question = paid.question;
				paidNow = paid.state !== null;
			}
			if (!resolvedNow && !paidNow) {
				return DIT_TEXTS.alreadyRecorded(question.question, result);
			}

			const summary = payoutSummary(question, result);
			await refreshQuestionMessage(discord, question, now);
			await announce(
				discord,
				question,
				DIT_TEXTS.announcement(
					question.authorId,
					question.question,
					summary,
					month,
					messageUrl(
						interaction.guild_id,
						question.channelId,
						question.messageId,
					),
				),
			);
			return DIT_TEXTS.resolved(question.question, summary, month);
		},
		DIT_TEXTS.setrFailed,
	);
}

/**
 * /setr の question のオートコンプリート: 結果を入れられる議題(自分が出して、締め切った議題)を候補に出す。
 * 3秒以内に返す必要があるので、読むのは ledger/dit.json だけにする。読めなければ、候補なしにする。
 */
export async function handleSetrAutocomplete(
	interaction: APIApplicationCommandAutocompleteGuildInteraction,
	github: GitHubContents,
): Promise<APIInteractionResponse> {
	const focused = interaction.data.options.find(
		(o) => "focused" in o && o.focused,
	);
	const typed =
		focused && "value" in focused && typeof focused.value === "string"
			? focused.value.trim().toLowerCase()
			: "";
	let choices: APIApplicationCommandOptionChoice<string>[] = [];
	try {
		const now = snowflakeToDate(interaction.id);
		choices = resolvableQuestions(
			await readDitState(github),
			interaction.member.user.id,
			now,
		)
			.filter((q) => q.question.toLowerCase().includes(typed))
			.slice(0, MAX_CHOICES)
			.map((q) => ({
				name:
					q.question.length > CHOICE_NAME_LIMIT
						? `${q.question.slice(0, CHOICE_NAME_LIMIT - 1)}…`
						: q.question,
				value: q.id,
			}));
	} catch (error) {
		console.error(
			`/setr autocomplete failed (interaction ${interaction.id}):`,
			error,
		);
	}
	return {
		type: InteractionResponseType.ApplicationCommandAutocompleteResult,
		data: { choices },
	};
}

/**
 * 結果を入れる議題を決める。決められなければ、返事の文を返す。
 * queryは、オートコンプリートで選んだ議題のIDか、人が打った文。
 * 空なら、結果を入れられる議題が1つだけのとき、それにする。
 * IDでないなら、結果を入れられる議題のうち、文にqueryを含むものが1つだけのとき、それにする。
 */
function chooseQuestion(
	state: DitState,
	userId: string,
	now: Date,
	query: string,
): DitQuestion | string {
	// IDで選んだ議題は、人のものでも返す。結果を入れられないことは、resolveQuestion が伝える
	const byId = state.questions.find((q) => q.id === query);
	if (byId) {
		return byId;
	}
	const candidates = resolvableQuestions(state, userId, now).filter((q) =>
		q.question.toLowerCase().includes(query.toLowerCase()),
	);
	const [first] = candidates;
	if (candidates.length === 1 && first) {
		return first;
	}
	if (candidates.length > 1) {
		return DIT_TEXTS.multipleCandidates;
	}
	return query === "" ? DIT_TEXTS.noCandidates : DIT_TEXTS.questionNotFound;
}

function problemText(error: DitError): string {
	switch (error.problem) {
		case "notAuthor":
			return DIT_TEXTS.notAuthor;
		case "beforeDeadline":
			return DIT_TEXTS.beforeDeadline;
		case "alreadyResolved":
			return DIT_TEXTS.alreadyResolved(error.result ?? "yes");
		default:
			return DIT_TEXTS.questionNotFound;
	}
}

/** 議題のチャンネルに、結果を知らせる。送れなくても、記録は済んでいるので、ログに残すだけにする */
async function announce(
	discord: DiscordApi,
	question: DitQuestion,
	content: string,
): Promise<void> {
	try {
		await discord.createMessage(question.channelId, {
			content,
			allowed_mentions: { parse: [] },
		});
	} catch (error) {
		console.error(
			`Failed to announce the result of the dit question ${question.id}:`,
			error,
		);
	}
}

function resolveCommitMessage(question: DitQuestion, result: DitSide): string {
	return [
		`dit: 「${shortQuestion(question.question)}」の結果を ${DIT_TEXTS.side(result)} にする`,
		"",
		`question: ${question.id}`,
		`author: ${question.authorId}`,
	].join("\n");
}

/** 配当の記録のコミットメッセージ */
function payoutCommitMessage(question: DitQuestion): string {
	const { winners, losers, flows } = computePayout(question);
	const names = (bets: typeof winners) =>
		bets.map((b) => b.userName || b.userId).join(", ");
	return [
		`dit: 「${shortQuestion(question.question)}」の配当 ${names(losers)} → ${names(winners)}`,
		"",
		`question: ${question.id}`,
		...flows.map(
			(f) => `${f.loser.userId} → ${f.winner.userId}: ${f.amount} dit`,
		),
	].join("\n");
}
