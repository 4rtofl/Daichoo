import { describe, expect, it } from "vitest";
import {
	betCustomId,
	parseBetCustomId,
	questionMessage,
} from "../src/dit/message.ts";
import {
	addQuestion,
	claimDue,
	computePayout,
	type DitBet,
	DitError,
	type DitQuestion,
	type DitSide,
	type DitState,
	formatDitState,
	MAX_BET,
	markPaid,
	parseDitState,
	payoutEntries,
	placeBet,
	releaseReminders,
	resolvableQuestions,
	resolveQuestion,
} from "../src/dit/state.ts";
import { parseBetAmount } from "../src/interactions/bet.ts";
import type { LedgerEntry } from "../src/ledger/entries.ts";
import { computeBalances, computeTransfers } from "../src/ledger/settlement.ts";
import { CHANNEL_ID, DEBTOR, PAYER } from "./helpers.ts";

const SEA = { id: "333333333333333333", username: "sea" };
const SKY = { id: "444444444444444444", username: "sky" };

/** 締め切りの1分前(日本時間の12月20日20時59分) */
const BEFORE_DEADLINE = new Date("2026-12-20T11:59:00Z");
/** 締め切りちょうど(日本時間の12月20日21時) */
const AT_DEADLINE = new Date("2026-12-20T12:00:00Z");
/** 結果の時刻ちょうど(日本時間の12月21日12時) */
const AT_RESULT = new Date("2026-12-21T03:00:00Z");

function question(overrides: Partial<DitQuestion> = {}): DitQuestion {
	return {
		id: "1577000000000000001",
		question: "明日は雪が降る?",
		authorId: PAYER.id,
		authorName: "ama",
		createdAt: "2026-12-19T12:00:00+09:00",
		betDeadline: "2026-12-20T21:00:00+09:00",
		resultAt: "2026-12-21T12:00:00+09:00",
		channelId: CHANNEL_ID,
		messageId: "800000000000000099",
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

function stateOf(...questions: DitQuestion[]): DitState {
	return { questions };
}

describe("parseDitState", () => {
	it("書いたものを、そのまま読める。ファイルがなければ、議題なし", () => {
		const state = stateOf(question({ bets: [bet(DEBTOR, "yes", 100)] }));
		expect(parseDitState(formatDitState(state))).toEqual(state);
		expect(parseDitState(null)).toEqual({ questions: [] });
	});

	it("書き方が正しくなければ、どこが違うかを付けてエラーにする", () => {
		expect(() => parseDitState("{")).toThrowError(/JSONとして読めません/);
		expect(() => parseDitState("{}")).toThrowError(/questions の配列/);
		const broken = formatDitState(
			stateOf(question({ bets: [{ ...bet(DEBTOR, "yes", 100), amount: 0 }] })),
		);
		expect(() => parseDitState(broken)).toThrowError(
			/questions\[0\]: bets\[0\]: amount は1から/,
		);
		const twice = formatDitState(
			stateOf(
				question({ bets: [bet(DEBTOR, "yes", 100), bet(DEBTOR, "no", 50)] }),
			),
		);
		expect(() => parseDitState(twice)).toThrowError(/同じ人/);
	});
});

describe("addQuestion", () => {
	it("同じIDの議題は、二重に足さない", () => {
		const state = addQuestion(stateOf(), question());
		expect(state?.questions).toHaveLength(1);
		expect(state && addQuestion(state, question())).toBeNull();
	});
});

describe("placeBet", () => {
	const input = {
		questionId: question().id,
		userId: DEBTOR.id,
		userName: "bee",
		betAt: "2026-12-20T20:00:00+09:00",
	};

	it("賭けを足す", () => {
		const outcome = placeBet(
			stateOf(question()),
			{ ...input, side: "yes", amount: 300 },
			BEFORE_DEADLINE,
		);
		expect(outcome.previous).toBeNull();
		expect(outcome.question.bets).toEqual([
			{
				userId: DEBTOR.id,
				userName: "bee",
				side: "yes",
				amount: 300,
				betAt: input.betAt,
			},
		]);
	});

	it("同じ人が賭け直すと、前の賭けと置き換える(反対の側にも変えられる)", () => {
		const state = stateOf(
			question({ bets: [bet(SEA, "no", 50), bet(DEBTOR, "yes", 300)] }),
		);
		const outcome = placeBet(
			state,
			{ ...input, side: "no", amount: 100 },
			BEFORE_DEADLINE,
		);
		expect(outcome.previous).toMatchObject({ side: "yes", amount: 300 });
		expect(
			outcome.question.bets.map((b) => [b.userId, b.side, b.amount]),
		).toEqual([
			[SEA.id, "no", 50],
			[DEBTOR.id, "no", 100],
		]);
	});

	it("0なら取り消す。同じ賭けや、賭けていない人の取り消しは、何も変えない", () => {
		const state = stateOf(question({ bets: [bet(DEBTOR, "yes", 300)] }));
		const cancel = placeBet(
			state,
			{ ...input, side: "yes", amount: 0 },
			BEFORE_DEADLINE,
		);
		expect(cancel.question.bets).toEqual([]);
		expect(
			placeBet(state, { ...input, side: "yes", amount: 300 }, BEFORE_DEADLINE)
				.state,
		).toBeNull();
		expect(
			placeBet(
				state,
				{ ...input, userId: SEA.id, side: "no", amount: 0 },
				BEFORE_DEADLINE,
			).state,
		).toBeNull();
	});

	it("締め切りの時刻からは、賭けられない", () => {
		expect(() =>
			placeBet(
				stateOf(question()),
				{ ...input, side: "yes", amount: 300 },
				AT_DEADLINE,
			),
		).toThrowError(DitError);
	});

	it("ない議題には賭けられない", () => {
		expect(() =>
			placeBet(
				stateOf(),
				{ ...input, side: "yes", amount: 300 },
				BEFORE_DEADLINE,
			),
		).toThrowError(expect.objectContaining({ problem: "notFound" }));
	});
});

describe("resolveQuestion", () => {
	const bets = [
		bet(PAYER, "yes", 100),
		bet(DEBTOR, "yes", 300),
		bet(SEA, "no", 500),
	];
	const input = {
		questionId: question().id,
		userId: PAYER.id,
		result: "yes" as const,
		resolvedAt: "2026-12-21T12:30:00+09:00",
	};

	it("議題を出した人が、締め切りの後に結果を入れる。やり取りがあれば、配当はまだ", () => {
		const outcome = resolveQuestion(
			stateOf(question({ bets })),
			input,
			AT_DEADLINE,
		);
		expect(outcome.question).toMatchObject({
			result: "yes",
			resolvedAt: input.resolvedAt,
			paidAt: null,
		});
	});

	it("やり取りがなければ、配当も済んだことにする", () => {
		const outcome = resolveQuestion(
			stateOf(question({ bets: [bet(SEA, "no", 500)] })),
			input,
			AT_DEADLINE,
		);
		expect(outcome.question.paidAt).toBe(input.resolvedAt);
	});

	it("議題を出した人でなければ、締め切り前なら、入れられない", () => {
		const state = stateOf(question({ bets }));
		expect(() =>
			resolveQuestion(state, { ...input, userId: SEA.id }, AT_DEADLINE),
		).toThrowError(expect.objectContaining({ problem: "notAuthor" }));
		expect(() => resolveQuestion(state, input, BEFORE_DEADLINE)).toThrowError(
			expect.objectContaining({ problem: "beforeDeadline" }),
		);
	});

	it("同じ結果なら何もしない。違う結果は入れられない", () => {
		const state = stateOf(
			question({ bets, result: "yes", resolvedAt: input.resolvedAt }),
		);
		expect(resolveQuestion(state, input, AT_RESULT).state).toBeNull();
		expect(() =>
			resolveQuestion(state, { ...input, result: "no" }, AT_RESULT),
		).toThrowError(
			expect.objectContaining({ problem: "alreadyResolved", result: "yes" }),
		);
	});
});

describe("resolvableQuestions", () => {
	it("自分が出して締め切った、結果がまだの議題と、配当を書けなかった議題", () => {
		const state = stateOf(
			question({ id: "1", resultAt: "2026-12-22T12:00:00+09:00" }),
			question({ id: "2" }),
			question({ id: "3", authorId: SEA.id }),
			question({ id: "4", betDeadline: "2026-12-21T21:00:00+09:00" }),
			question({ id: "5", result: "yes", resolvedAt: "t", paidAt: "t" }),
			question({ id: "6", result: "no", resolvedAt: "t", paidAt: null }),
		);
		expect(
			resolvableQuestions(state, PAYER.id, AT_DEADLINE).map((q) => q.id),
		).toEqual(["2", "6", "1"]);
	});
});

describe("markPaid", () => {
	it("配当を書いた時刻を一度だけ書く", () => {
		const state = stateOf(question({ result: "yes", resolvedAt: "t" }));
		const paid = markPaid(state, question().id, "2026-12-21T12:30:00+09:00");
		expect(paid.question.paidAt).toBe("2026-12-21T12:30:00+09:00");
		expect(paid.state && markPaid(paid.state, question().id, "x").state).toBe(
			null,
		);
	});
});

describe("computePayout", () => {
	it("負けた側の dit を、勝った人に、賭けた dit に比例して分ける", () => {
		const payout = computePayout(
			question({
				bets: [
					bet(PAYER, "yes", 100),
					bet(DEBTOR, "yes", 300),
					bet(SEA, "no", 500),
				],
				result: "yes",
			}),
		);
		expect(payout.totalLost).toBe(500);
		expect(payout.totalWon).toBe(400);
		expect(Object.fromEntries(payout.gains)).toEqual({
			[PAYER.id]: 125,
			[DEBTOR.id]: 375,
		});
	});

	it("円に割り切れない分は、切り捨てた端数の大きい人から1円ずつ足し、合計を負けた側の合計と同じにする", () => {
		// 1004 × 1/3 = 334.67、1004 × 2/3 = 669.33 なので、切り捨てると 1003。足りない1円は、端数の大きい PAYER に
		const payout = computePayout(
			question({
				bets: [
					bet(PAYER, "no", 1),
					bet(DEBTOR, "no", 2),
					bet(SEA, "yes", 1001),
					bet(SKY, "yes", 3),
				],
				result: "no",
			}),
		);
		expect(Object.fromEntries(payout.gains)).toEqual({
			[PAYER.id]: 335,
			[DEBTOR.id]: 669,
		});
		// 負けた人(賭けた順)の dit を、勝った人(賭けた順)に順に割り当てる
		expect(
			payout.flows.map((f) => [f.loser.userId, f.winner.userId, f.amount]),
		).toEqual([
			[SEA.id, PAYER.id, 335],
			[SEA.id, DEBTOR.id, 666],
			[SKY.id, DEBTOR.id, 3],
		]);
	});

	it("端数が同じなら、賭けた dit の多い人、先に賭けた人の順に1円を足す", () => {
		const later = (user: { id: string; username: string }, amount: number) => ({
			...bet(user, "yes", amount),
			betAt: "2026-12-19T14:00:00+09:00",
		});
		const gains = (bets: DitBet[]) =>
			Object.fromEntries(
				computePayout(question({ bets, result: "yes" })).gains,
			);
		// 100 × 1/3 は、3人とも 33.33
		expect(
			gains([
				later(PAYER, 1),
				bet(DEBTOR, "yes", 1),
				later(SKY, 1),
				bet(SEA, "no", 100),
			]),
		).toEqual({ [PAYER.id]: 34, [DEBTOR.id]: 33, [SKY.id]: 33 });
		// 7 × 2/4 = 3.5、7 × 1/4 = 1.75、7 × 1/4 = 1.75。切り捨てると 5 で、足りない2円は端数の大きい2人に
		expect(
			gains([
				bet(PAYER, "yes", 2),
				bet(DEBTOR, "yes", 1),
				bet(SKY, "yes", 1),
				bet(SEA, "no", 7),
			]),
		).toEqual({ [PAYER.id]: 3, [DEBTOR.id]: 2, [SKY.id]: 2 });
	});

	it("どんな賭けでも、取り分の合計は負けた側の合計と同じで、比例の額との差は1円未満", () => {
		let seed = 1;
		const random = (n: number) => {
			seed = (seed * 1103515245 + 12345) % 2 ** 31;
			return seed % n;
		};
		for (let i = 0; i < 2000; i++) {
			const bets = Array.from({ length: 2 + random(10) }, (_, j) =>
				bet(
					{ id: String(100000000000000000n + BigInt(j)), username: `u${j}` },
					random(2) === 0 ? "yes" : "no",
					1 + random(random(2) === 0 ? MAX_BET : 50),
				),
			);
			const payout = computePayout(question({ bets, result: "yes" }));
			if (payout.flows.length === 0) {
				continue;
			}
			const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
			expect(sum([...payout.gains.values()])).toBe(payout.totalLost);
			for (const winner of payout.winners) {
				const gain = payout.gains.get(winner.userId) ?? 0;
				expect(
					Math.abs(gain - (payout.totalLost * winner.amount) / payout.totalWon),
				).toBeLessThan(1);
				expect(
					sum(
						payout.flows
							.filter((f) => f.winner === winner)
							.map((f) => f.amount),
					),
				).toBe(gain);
			}
			for (const loser of payout.losers) {
				expect(
					sum(
						payout.flows.filter((f) => f.loser === loser).map((f) => f.amount),
					),
				).toBe(loser.amount);
			}
		}
	});
});

describe("payoutEntries", () => {
	it("負けた人から勝った人への支払いごとに1行の記録にし、精算で払う額になる", () => {
		const resolved = question({
			bets: [
				bet(PAYER, "yes", 100),
				bet(DEBTOR, "yes", 300),
				bet(SEA, "no", 500),
			],
			result: "yes",
			resolvedAt: "2026-12-21T12:30:00+09:00",
		});
		const entries = payoutEntries(resolved, 100);
		expect(entries).toEqual([
			{
				id: `dit-${resolved.id}-${SEA.id}-${PAYER.id}`,
				recordedAt: "2026-12-21T12:30:00+09:00",
				payerId: PAYER.id,
				payerName: PAYER.username,
				debtorId: SEA.id,
				debtorName: SEA.username,
				amount: 125,
				split: 1,
				memo: "dit: 明日は雪が降る?",
			},
			{
				id: `dit-${resolved.id}-${SEA.id}-${DEBTOR.id}`,
				recordedAt: "2026-12-21T12:30:00+09:00",
				payerId: DEBTOR.id,
				payerName: DEBTOR.username,
				debtorId: SEA.id,
				debtorName: SEA.username,
				amount: 375,
				split: 1,
				memo: "dit: 明日は雪が降る?",
			},
		]);
		expect(computeTransfers(computeBalances(entries))).toEqual([
			{ fromId: SEA.id, toId: DEBTOR.id, amount: 375 },
			{ fromId: SEA.id, toId: PAYER.id, amount: 125 },
		]);
	});

	it("ほかの記録と同じ月に精算しても、dit に関わらない人の受け取る額は変わらない", () => {
		// SKY が PAYER に 1,000円おごった。PAYER は dit で 125 受け取るので、SKY に払うのは 875円に減るが、
		// 減った 125円は、負けた SEA が SKY に払うので、SKY が受け取るのは 1,000円のまま
		const ogori: LedgerEntry = {
			id: "1577000000000000099",
			recordedAt: "2026-12-10T19:00:00+09:00",
			payerId: SKY.id,
			payerName: SKY.username,
			debtorId: PAYER.id,
			debtorName: PAYER.username,
			amount: 1000,
			split: 1,
			memo: "焼肉",
		};
		const dit = payoutEntries(
			question({
				bets: [
					bet(PAYER, "yes", 100),
					bet(DEBTOR, "yes", 300),
					bet(SEA, "no", 500),
				],
				result: "yes",
				resolvedAt: "2026-12-21T12:30:00+09:00",
			}),
			100,
		);
		const transfers = computeTransfers(computeBalances([ogori, ...dit]));
		const received = (id: string) =>
			transfers.filter((t) => t.toId === id).reduce((a, t) => a + t.amount, 0);
		const paid = (id: string) =>
			transfers
				.filter((t) => t.fromId === id)
				.reduce((a, t) => a + t.amount, 0);
		expect(received(SKY.id)).toBe(1000);
		expect(paid(PAYER.id)).toBe(875);
		expect(received(DEBTOR.id)).toBe(375);
		expect(paid(SEA.id)).toBe(500);
	});

	it("勝った人か負けた人がいなければ、やり取りはない", () => {
		const resolvedAt = "2026-12-21T12:30:00+09:00";
		expect(
			payoutEntries(
				question({ bets: [bet(SEA, "no", 500)], result: "yes", resolvedAt }),
				100,
			),
		).toEqual([]);
		expect(
			payoutEntries(
				question({ bets: [bet(SEA, "no", 500)], result: "no", resolvedAt }),
				100,
			),
		).toEqual([]);
	});
});

describe("claimDue", () => {
	const stamp = "2026-12-21T12:00:00+09:00";

	it("締め切った議題と、結果の時刻になった議題に、処理した時刻を書く", () => {
		const state = stateOf(
			question({ id: "1" }),
			question({ id: "2", closedAt: "x" }),
			question({
				id: "3",
				betDeadline: "2026-12-22T21:00:00+09:00",
				resultAt: "2026-12-23T12:00:00+09:00",
			}),
			question({ id: "4", result: "yes", resolvedAt: "x", paidAt: "x" }),
		);
		const due = claimDue(state, AT_RESULT, stamp);
		expect(due.toClose.map((q) => q.id)).toEqual(["1"]);
		expect(due.toRemind.map((q) => q.id)).toEqual(["1", "2"]);
		expect(due.state?.questions.map((q) => [q.closedAt, q.remindedAt])).toEqual(
			[
				[stamp, stamp],
				["x", stamp],
				[null, null],
				[null, null],
			],
		);
		// 書いた後は、もう何もしない
		expect(due.state && claimDue(due.state, AT_RESULT, stamp).state).toBeNull();
	});

	it("締め切り前なら、何もしない", () => {
		expect(
			claimDue(stateOf(question()), BEFORE_DEADLINE, stamp).state,
		).toBeNull();
	});

	it("送れなかった知らせは、時刻を消して、送り直せるようにする", () => {
		const state = stateOf(question({ remindedAt: stamp, closedAt: stamp }));
		const released = releaseReminders(state, [question().id], stamp);
		expect(released?.questions[0]?.remindedAt).toBeNull();
		// ほかの見回りが書いた時刻は消さない
		expect(releaseReminders(state, [question().id], "other")).toBeNull();
	});
});

describe("questionMessage", () => {
	it("賭けられる議題は、賭けた人の一覧と、押せるボタンを付ける", () => {
		const message = questionMessage(
			question({
				bets: [
					bet(DEBTOR, "yes", 300),
					bet(SEA, "yes", 1000),
					bet(PAYER, "no", 50),
				],
			}),
			BEFORE_DEADLINE,
		);
		const embed = message.embeds[0];
		expect(embed?.title).toBe("明日は雪が降る?");
		expect(embed?.description).toContain(`<@${PAYER.id}> が出した議題です`);
		expect(embed?.fields?.[0]).toEqual({
			name: "締め切り",
			value: "<t:1797768000:f>(<t:1797768000:R>)",
			inline: true,
		});
		expect(embed?.fields?.slice(2)).toEqual([
			{
				name: "Yes 2人・1,300 dit",
				value: `<@${SEA.id}> 1,000 dit\n<@${DEBTOR.id}> 300 dit`,
				inline: false,
			},
			{ name: "No 1人・50 dit", value: `<@${PAYER.id}> 50 dit`, inline: false },
		]);
		expect(message.components[0]?.components).toEqual([
			expect.objectContaining({
				label: "Yes",
				custom_id: `dit:bet:${question().id}:yes`,
				disabled: false,
			}),
			expect.objectContaining({
				label: "No",
				custom_id: `dit:bet:${question().id}:no`,
				disabled: false,
			}),
		]);
	});

	it("締め切った議題は、ボタンを押せなくする", () => {
		const message = questionMessage(question(), AT_DEADLINE);
		expect(message.embeds[0]?.description).toContain("賭けは締め切りました");
		expect(
			message.components[0]?.components.every((button) => button.disabled),
		).toBe(true);
	});

	it("結果の出た議題は、勝ち負けと、増えた・減った dit を書く", () => {
		const message = questionMessage(
			question({
				bets: [
					bet(PAYER, "yes", 100),
					bet(DEBTOR, "yes", 300),
					bet(SEA, "no", 1000),
				],
				result: "no",
				resolvedAt: "2026-12-21T12:30:00+09:00",
			}),
			AT_RESULT,
		);
		const embed = message.embeds[0];
		expect(embed?.description).toBe(
			"結果は **No** でした。Yes に賭けた 400 dit を、No に賭けた1人で、賭けた額に比例して分けました。",
		);
		expect(embed?.fields?.slice(2)).toEqual([
			{
				name: "Yes(負け) 2人・400 dit",
				value: `<@${DEBTOR.id}> 300 dit(−300 dit)\n<@${PAYER.id}> 100 dit(−100 dit)`,
				inline: false,
			},
			{
				name: "No(勝ち) 1人・1,000 dit",
				value: `<@${SEA.id}> 1,000 dit(+400 dit)`,
				inline: false,
			},
		]);
	});

	it("勝った人ごとに、賭けた dit に比例した取り分を書く", () => {
		const message = questionMessage(
			question({
				bets: [
					bet(PAYER, "yes", 100),
					bet(DEBTOR, "yes", 300),
					bet(SEA, "no", 1001),
				],
				result: "yes",
				resolvedAt: "2026-12-21T12:30:00+09:00",
			}),
			AT_RESULT,
		);
		// 1001 × 100/400 = 250.25、1001 × 300/400 = 750.75。足りない1円は、端数の大きい DEBTOR に
		expect(message.embeds[0]?.fields?.[2]).toEqual({
			name: "Yes(勝ち) 2人・400 dit",
			value: `<@${DEBTOR.id}> 300 dit(+751 dit)\n<@${PAYER.id}> 100 dit(+250 dit)`,
			inline: false,
		});
	});
});

describe("ボタンのcustom_id", () => {
	it("議題のIDと、Yes か No かを読み戻せる", () => {
		expect(parseBetCustomId(betCustomId("123", "no"))).toEqual({
			questionId: "123",
			side: "no",
		});
		expect(parseBetCustomId("dit:bet:abc:yes")).toBeNull();
		expect(parseBetCustomId("other")).toBeNull();
	});
});

describe("parseBetAmount", () => {
	it("カンマや全角の数字も読む。0は取り消し", () => {
		expect(parseBetAmount("1,000")).toBe(1000);
		expect(parseBetAmount("１０００")).toBe(1000);
		expect(parseBetAmount(" 0 ")).toBe(0);
	});

	it("整数でないものや、上限を超えるものは読まない", () => {
		expect(parseBetAmount("-1")).toBeNull();
		expect(parseBetAmount("1.5")).toBeNull();
		expect(parseBetAmount("abc")).toBeNull();
		expect(parseBetAmount("1000001")).toBeNull();
		expect(parseBetAmount(undefined)).toBeNull();
	});
});
