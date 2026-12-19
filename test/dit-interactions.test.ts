import type { APIEmbed } from "discord-api-types/v10";
import { beforeEach, describe, expect, it } from "vitest";
import { betCustomId } from "../src/dit/message.ts";
import {
	type DitBet,
	type DitQuestion,
	type DitSide,
	formatDitState,
	parseDitState,
} from "../src/dit/state.ts";
import { handleInteractionRequest } from "../src/interactions/handler.ts";
import { parseEntries } from "../src/ledger/entries.ts";
import {
	autocompleteInteraction,
	buttonInteraction,
	CHANNEL_ID,
	commandInteraction,
	createContext,
	createFakeFetch,
	createSigner,
	DEBTOR,
	FakeDiscord,
	FakeGitHub,
	GUILD_ID,
	modalSubmitInteraction,
	PAYER,
	SOURCE_CHANNEL_ID,
	snowflakeAt,
	testEnv,
} from "./helpers.ts";

const SEA = { id: "333333333333333333", username: "sea" };
const DIT_PATH = "ledger/dit.json";

/** /setq を実行した時刻(日本時間の12月19日12時) */
const SETQ_AT = "2026-12-19T03:00:00Z";
const QUESTION_ID = snowflakeAt(SETQ_AT);
const MESSAGE_ID = "800000000000000099";
/** 締め切りの前(日本時間の12月20日20時) */
const BEFORE_DEADLINE = "2026-12-20T11:00:00Z";
/** 結果の時刻の後(日本時間の12月21日12時30分) */
const AFTER_RESULT = "2026-12-21T03:30:00Z";

let signer: Awaited<ReturnType<typeof createSigner>>;
let github: FakeGitHub;
let discord: FakeDiscord;

beforeEach(async () => {
	signer ??= await createSigner();
	github = new FakeGitHub();
	discord = new FakeDiscord();
});

/** 署名したリクエストをWorkerに渡し、返事と、waitUntilの処理が終わった後の状態を返す */
async function send(interaction: unknown) {
	const { fetch, requests } = createFakeFetch(github, discord);
	const { ctx, finish } = createContext();
	const response = await handleInteractionRequest(
		await signer.request(interaction),
		testEnv(signer.publicKeyHex),
		ctx,
		fetch,
	);
	await finish();
	return { body: await response.json(), requests };
}

function question(overrides: Partial<DitQuestion> = {}): DitQuestion {
	return {
		id: QUESTION_ID,
		question: "明日は雪が降る?",
		authorId: PAYER.id,
		authorName: "ama",
		createdAt: "2026-12-19T12:00:00+09:00",
		betDeadline: "2026-12-20T21:00:00+09:00",
		resultAt: "2026-12-21T12:00:00+09:00",
		channelId: CHANNEL_ID,
		messageId: MESSAGE_ID,
		bets: [],
		closedAt: null,
		remindedAt: null,
		result: null,
		resolvedAt: null,
		paidAt: null,
		...overrides,
	};
}

function bet(
	user: { id: string; username: string },
	side: DitSide,
	amount: number,
): DitBet {
	return {
		userId: user.id,
		userName: user.username,
		side,
		amount,
		betAt: "2026-12-19T13:00:00+09:00",
	};
}

function seed(...questions: DitQuestion[]) {
	github.setFile(DIT_PATH, formatDitState({ questions }));
}

function savedQuestions(): DitQuestion[] {
	return parseDitState(github.content(DIT_PATH) ?? null).questions;
}

function setq(
	text: string,
	deadline: string,
	resultAt: string,
	overrides: { id?: string } = {},
) {
	return commandInteraction(
		"setq",
		[
			{ type: 3, name: "question", value: text },
			{ type: 3, name: "deadline", value: deadline },
			{ type: 3, name: "result_at", value: resultAt },
		],
		{ id: overrides.id ?? QUESTION_ID },
	);
}

function setr(
	result: "y" | "n",
	options: { question?: string; at?: string; user?: typeof PAYER } = {},
) {
	return commandInteraction(
		"setr",
		[
			{ type: 3, name: "result", value: result },
			...(options.question === undefined
				? []
				: [{ type: 3 as const, name: "question", value: options.question }]),
		],
		{ id: snowflakeAt(options.at ?? AFTER_RESULT), user: options.user },
	);
}

function submitBet(
	side: DitSide,
	amount: string,
	options: { at?: string; user?: typeof PAYER } = {},
) {
	return modalSubmitInteraction(
		betCustomId(QUESTION_ID, side),
		{ amount },
		{ id: snowflakeAt(options.at ?? BEFORE_DEADLINE), user: options.user },
	);
}

describe("/setq", () => {
	it("実行したチャンネルに、Yes と No のボタンが付いた議題を送り、ledger/dit.json に書く", async () => {
		const { body } = await send(
			setq("明日は  雪が降る?", "12/20 21:00", "2026-12-21 12:00"),
		);

		// 本人にだけ見える保留の返事
		expect(body).toEqual({ type: 5, data: { flags: 64 } });
		expect(discord.messages).toHaveLength(1);
		const posted = discord.messages[0];
		expect(posted?.channelId).toBe(SOURCE_CHANNEL_ID);
		const embeds = posted?.body.embeds as APIEmbed[];
		expect(embeds[0]?.title).toBe("明日は 雪が降る?");
		expect(posted?.body.components).toEqual([
			{
				type: 1,
				components: [
					expect.objectContaining({
						type: 2,
						label: "Yes",
						custom_id: `dit:bet:${QUESTION_ID}:yes`,
					}),
					expect.objectContaining({
						type: 2,
						label: "No",
						custom_id: `dit:bet:${QUESTION_ID}:no`,
					}),
				],
			},
		]);
		expect(savedQuestions()).toEqual([
			question({
				question: "明日は 雪が降る?",
				channelId: SOURCE_CHANNEL_ID,
				messageId: "800000000000000001",
			}),
		]);
		expect(github.commits[0]?.message.split("\n")[0]).toBe(
			"dit: 議題「明日は 雪が降る?」(ama)",
		);
		expect(discord.edits[0]?.content).toBe(
			`議題を出しました。https://discord.com/channels/${GUILD_ID}/${SOURCE_CHANNEL_ID}/800000000000000001`,
		);
	});

	it("日時が読めないか、順番がおかしければ、何もせずに断る", async () => {
		for (const [deadline, resultAt, reply] of [
			["あした", "2026-12-21 12:00", /締め切りは「2026-12-20 21:00」/],
			["12/20 21:00", "12/21", /結果が出る日時は「2026-12-20 21:00」/],
			["2026-12-19 11:00", "2026-12-21 12:00", /もう過ぎています/],
			["12/20 21:00", "12/20 20:00", /締め切りと同じか、それより後/],
			["12/20 21:00", "2028-01-01 00:00", /1年以内/],
		] as const) {
			const { body, requests } = await send(setq("雪?", deadline, resultAt));
			expect(body).toMatchObject({
				type: 4,
				data: { flags: 64, content: expect.stringMatching(reply) },
			});
			expect(requests).toHaveLength(0);
		}
	});

	it("Botがチャンネルに送れなければ、議題を書かない", async () => {
		discord.createStatus = 403;
		await send(setq("雪?", "12/20 21:00", "2026-12-21 12:00"));
		expect(github.content(DIT_PATH)).toBeUndefined();
		expect(discord.edits[0]?.content).toMatch(/権限があるか確かめてください/);
	});

	it("議題を書けなければ、送ったメッセージを消す", async () => {
		github.failing = true;
		await send(setq("雪?", "12/20 21:00", "2026-12-21 12:00"));
		expect(discord.deleted).toEqual(["800000000000000001"]);
		expect(discord.edits[0]?.content).toMatch(/議題を保存できませんでした/);
	});
});

describe("賭けのボタンとモーダル", () => {
	it("ボタンを押すと、議題を上に出したモーダルを返す(台帳は読まない)", async () => {
		const { body, requests } = await send(
			buttonInteraction(
				betCustomId(QUESTION_ID, "no"),
				{ id: MESSAGE_ID, channelId: CHANNEL_ID, title: "明日は雪が降る?" },
				{ id: snowflakeAt(BEFORE_DEADLINE) },
			),
		);
		expect(requests).toHaveLength(0);
		expect(body).toEqual({
			type: 9,
			data: {
				custom_id: `dit:bet:${QUESTION_ID}:no`,
				title: "No に賭ける",
				components: [
					{ type: 10, content: "**明日は雪が降る?**" },
					expect.objectContaining({
						type: 18,
						label: "賭ける dit(1 dit = 1円)",
						component: expect.objectContaining({
							type: 4,
							custom_id: "amount",
							required: true,
						}),
					}),
				],
			},
		});
	});

	it("モーダルで入れた dit を賭けに書き、議題のメッセージの一覧を書き換える", async () => {
		seed(question());
		const { body } = await send(submitBet("yes", "1,000"));

		expect(body).toEqual({ type: 5, data: { flags: 64 } });
		expect(savedQuestions()[0]?.bets).toEqual([
			{
				userId: PAYER.id,
				userName: "ama",
				side: "yes",
				amount: 1000,
				betAt: "2026-12-20T20:00:00+09:00",
			},
		]);
		expect(github.commits[0]?.message.split("\n")[0]).toBe(
			"dit: ama が「明日は雪が降る?」の Yes に 1000 dit 賭ける",
		);
		expect(discord.messageEdits).toHaveLength(1);
		const edit = discord.messageEdits[0];
		expect([edit?.channelId, edit?.messageId]).toEqual([
			CHANNEL_ID,
			MESSAGE_ID,
		]);
		const embeds = edit?.body.embeds as APIEmbed[];
		expect(embeds[0]?.fields?.[2]).toEqual({
			name: "Yes 1人・1,000 dit",
			value: `<@${PAYER.id}> 1,000 dit`,
			inline: false,
		});
		expect(discord.edits[0]?.content).toBe(
			"「明日は雪が降る?」の Yes に 1,000 dit 賭けました。",
		);
	});

	it("賭け直すと置き換え、0を入れると取り消す", async () => {
		seed(question({ bets: [bet(PAYER, "yes", 1000)] }));
		await send(submitBet("no", "500"));
		expect(savedQuestions()[0]?.bets).toMatchObject([
			{ userId: PAYER.id, side: "no", amount: 500 },
		]);
		expect(discord.edits[0]?.content).toBe(
			"「明日は雪が降る?」の賭けを、Yes 1,000 dit から No 500 dit に変えました。",
		);

		await send(submitBet("no", "0"));
		expect(savedQuestions()[0]?.bets).toEqual([]);
		expect(discord.edits[1]?.content).toBe(
			"「明日は雪が降る?」の賭け(No 500 dit)を取り消しました。",
		);
	});

	it("締め切りを過ぎてから送ったモーダルは、記録しない", async () => {
		seed(question());
		await send(submitBet("yes", "100", { at: "2026-12-20T12:00:00Z" }));
		expect(github.commits).toHaveLength(0);
		expect(discord.messageEdits).toHaveLength(0);
		expect(discord.edits[0]?.content).toBe(
			"この議題の賭けは、もう締め切りました。",
		);
	});

	it("dit が整数でなければ、台帳を読まずに断る", async () => {
		const { body, requests } = await send(submitBet("yes", "たくさん"));
		expect(body).toMatchObject({ type: 4, data: { flags: 64 } });
		expect(requests).toHaveLength(0);
	});

	it("議題がなければ、そう伝える", async () => {
		await send(submitBet("yes", "100"));
		expect(discord.edits[0]?.content).toBe("議題が見つかりません。");
	});
});

describe("/setr", () => {
	const bets = [
		bet(PAYER, "yes", 100),
		bet(DEBTOR, "yes", 300),
		bet(SEA, "no", 500),
	];

	it("結果を入れ、負けた人の dit を勝った人で賭けた額に比例して分けて台帳に書き、議題のチャンネルに知らせる", async () => {
		seed(question({ bets }));
		const { body } = await send(setr("y"));

		expect(body).toEqual({ type: 5, data: { flags: 64 } });
		expect(savedQuestions()[0]).toMatchObject({
			result: "yes",
			resolvedAt: "2026-12-21T12:30:00+09:00",
			paidAt: "2026-12-21T12:30:00+09:00",
		});
		// 結果を入れた月(12月)の台帳に、負けた人から勝った人への支払いごとに書く。500 dit を 100 : 300 で分ける
		const entries = parseEntries(github.content("ledger/2026-12.tsv") ?? "");
		expect(
			entries.map((e) => [e.payerId, e.debtorId, e.amount, e.split, e.memo]),
		).toEqual([
			[PAYER.id, SEA.id, 125, 1, "dit: 明日は雪が降る?"],
			[DEBTOR.id, SEA.id, 375, 1, "dit: 明日は雪が降る?"],
		]);
		expect(github.commits.map((c) => c.message.split("\n")[0])).toEqual([
			"dit: 「明日は雪が降る?」の結果を Yes にする",
			"dit: 「明日は雪が降る?」の配当 sea → ama, bee",
			"dit: 「明日は雪が降る?」の配当を台帳に書いた",
		]);
		// 議題のメッセージは、結果を書いて、ボタンを押せなくする
		const edited = discord.messageEdits[0]?.body;
		expect((edited?.embeds as APIEmbed[] | undefined)?.[0]?.description).toBe(
			"結果は **Yes** でした。No に賭けた 500 dit を、Yes に賭けた2人で、賭けた額に比例して分けました。",
		);
		expect(JSON.stringify(edited?.components)).not.toContain(
			'"disabled":false',
		);
		expect(discord.messages).toEqual([
			{
				channelId: CHANNEL_ID,
				body: {
					content: `<@${PAYER.id}> が議題「明日は雪が降る?」の結果を入れました。結果は **Yes** です。No に賭けた 500 dit を、Yes に賭けた2人で、賭けた額に比例して分けました。受け取るのは <@${DEBTOR.id}> 375 dit、<@${PAYER.id}> 125 dit で、2026年12月の精算に入ります。\nhttps://discord.com/channels/${GUILD_ID}/${CHANNEL_ID}/${MESSAGE_ID}`,
					allowed_mentions: { parse: [] },
				},
			},
		]);
		expect(discord.edits[0]?.content).toBe(
			`「明日は雪が降る?」の結果を Yes と記録しました。No に賭けた 500 dit を、Yes に賭けた2人で、賭けた額に比例して分けました。受け取るのは <@${DEBTOR.id}> 375 dit、<@${PAYER.id}> 125 dit で、2026年12月の精算に入ります。`,
		);
	});

	it("同じ結果を入れ直しても、二重には書かない。違う結果は入れられない", async () => {
		seed(question({ bets }));
		await send(setr("y"));
		const commits = github.commits.length;

		await send(setr("y", { question: QUESTION_ID }));
		expect(github.commits).toHaveLength(commits);
		expect(discord.edits[1]?.content).toBe(
			"「明日は雪が降る?」の結果は、もう Yes と記録してあります。",
		);

		await send(setr("n", { question: QUESTION_ID }));
		expect(github.commits).toHaveLength(commits);
		expect(discord.edits[2]?.content).toMatch(/もう Yes と入っています/);
	});

	it("やり取りがなければ、台帳には書かない", async () => {
		seed(question({ bets: [bet(SEA, "no", 500)] }));
		await send(setr("y"));
		expect(github.content("ledger/2026-12.tsv")).toBeUndefined();
		expect(github.commits).toHaveLength(1);
		expect(discord.edits[0]?.content).toBe(
			"「明日は雪が降る?」の結果を Yes と記録しました。Yes に賭けた人がいないので、dit のやり取りはありません。",
		);
	});

	it("議題を出した人でなければ、締め切り前なら、結果を入れられない", async () => {
		seed(question({ bets }));
		await send(setr("y", { question: QUESTION_ID, user: SEA }));
		expect(discord.edits[0]?.content).toBe(
			"結果を入れられるのは、議題を出した人だけです。",
		);

		await send(setr("y", { question: QUESTION_ID, at: BEFORE_DEADLINE }));
		expect(discord.edits[1]?.content).toBe(
			"まだ締め切り前なので、結果を入れられません。",
		);
		// 議題を選ばなければ、結果を入れられる議題がない
		await send(setr("y", { at: BEFORE_DEADLINE }));
		expect(discord.edits[2]?.content).toMatch(
			/結果を入れられる議題がありません/,
		);
		expect(github.commits).toHaveLength(0);
	});

	it("結果を入れられる議題が複数なら、選んでもらう。打った文で選んでもよい", async () => {
		seed(
			question({ bets }),
			question({ id: "1577000000000000002", question: "週末は晴れる?" }),
		);
		await send(setr("y"));
		expect(discord.edits[0]?.content).toMatch(/複数あります/);

		await send(setr("n", { question: "晴れ" }));
		expect(savedQuestions().map((q) => q.result)).toEqual([null, "no"]);
	});

	it("配当を台帳に書けなかったら、同じ結果で入れ直すと、続きから書く", async () => {
		seed(question({ bets }));
		github.setFile("ledger/2026-12.tsv", "id\tamount\n1\t100\n");
		await send(setr("y"));
		expect(discord.edits[0]?.content).toMatch(
			/結果は記録しましたが、台帳のファイル ledger\/2026-12.tsv の書き方が正しくない/,
		);
		expect(savedQuestions()[0]).toMatchObject({ result: "yes", paidAt: null });
		expect(discord.messages).toHaveLength(0);

		// 台帳を直して(ここでは消して)、議題を選ばずに入れ直す
		github.files.delete("ledger/2026-12.tsv");
		await send(setr("y", { at: "2026-12-21T04:00:00Z" }));
		expect(
			parseEntries(github.content("ledger/2026-12.tsv") ?? ""),
		).toHaveLength(2);
		expect(savedQuestions()[0]?.paidAt).toBe("2026-12-21T13:00:00+09:00");
		expect(discord.messages).toHaveLength(1);
	});

	it("question のオートコンプリートで、結果を入れられる自分の議題を出す", async () => {
		seed(
			question(),
			question({ id: "1577000000000000002", question: "週末は晴れる?" }),
			question({ id: "1577000000000000003", authorId: SEA.id }),
			question({
				id: "1577000000000000004",
				betDeadline: "2026-12-30T21:00:00+09:00",
				resultAt: "2026-12-31T12:00:00+09:00",
			}),
		);
		const autocomplete = (typed: string) =>
			autocompleteInteraction(
				"setr",
				[
					{ type: 3, name: "result", value: "y" },
					{ type: 3, name: "question", value: typed, focused: true },
				],
				{ id: snowflakeAt(AFTER_RESULT) },
			);

		const { body } = await send(autocomplete(""));
		expect(body).toEqual({
			type: 8,
			data: {
				choices: [
					{ name: "明日は雪が降る?", value: QUESTION_ID },
					{ name: "週末は晴れる?", value: "1577000000000000002" },
				],
			},
		});
		const filtered = await send(autocomplete("晴れ"));
		expect(filtered.body).toEqual({
			type: 8,
			data: {
				choices: [{ name: "週末は晴れる?", value: "1577000000000000002" }],
			},
		});
	});
});
