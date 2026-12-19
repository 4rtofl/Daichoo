import {
	LEDGER_DIR,
	type LedgerEntry,
	LedgerFormatError,
	MAX_AMOUNT,
} from "../ledger/entries.ts";

/*
 * Daichoo Token(dit)の議題と賭け。台帳のフォルダの ledger/dit.json に、議題ごとに、賭けと結果を書く。
 * 1 dit は1円として数える。/setq で議題を出し、締め切りまでに Yes か No に dit を賭け、
 * /setr で結果が入ると、負けた側が賭けた dit を、勝った人に、賭けた dit に比例して分ける(computePayout)。
 * 分けた額は、結果を入れた月の台帳(ledger/2026-12.tsv など)に、負けた人が勝った人に払う記録として書く(payoutEntries)。
 * そのため、手に入れた(失った)dit は、毎月の精算で、ほかの記録と差し引きされる。
 * 支払いが減った人の分は、負けた人が払うので、ほかの人が受け取る額は変わらない。
 */

export const DIT_PATH = `${LEDGER_DIR}/dit.json`;

/** 議題の文の長さの上限 */
export const MAX_QUESTION_LENGTH = 200;

/** 賭けられる dit の上限。おごりの金額の上限と同じ */
export const MAX_BET = MAX_AMOUNT;

export type DitSide = "yes" | "no";

/** 1人の賭け。1つの議題には、1人1つだけ賭けられる(賭け直すと置き換わる) */
export interface DitBet {
	userId: string;
	/** 賭けた時点の表示名(GitHubで読む人のために書く) */
	userName: string;
	side: DitSide;
	/** 賭けた dit(1 dit = 1円) */
	amount: number;
	/** 賭けた時刻(日本時間のISO 8601) */
	betAt: string;
}

export interface DitQuestion {
	/** /setq を実行したInteractionのID */
	id: string;
	question: string;
	/** 議題を出した人。結果を入れられるのは、この人だけ */
	authorId: string;
	authorName: string;
	createdAt: string;
	/** 賭けの締め切り。この時刻からは賭けられない */
	betDeadline: string;
	/** 結果が出る時刻。この時刻に、議題を出した人に結果を入れるよう知らせる */
	resultAt: string;
	/** 議題のメッセージ(Yes と No のボタンが付いたもの)を送ったチャンネルと、メッセージのID */
	channelId: string;
	messageId: string;
	bets: DitBet[];
	/** 締め切ったことを、メッセージに書いた時刻。まだならnull */
	closedAt: string | null;
	/** 結果を入れるよう知らせた時刻。まだならnull */
	remindedAt: string | null;
	result: DitSide | null;
	/** 結果を入れた時刻。配当は、この時刻の月の台帳に書く */
	resolvedAt: string | null;
	/**
	 * 配当を月の台帳に書いた時刻。やり取りのない議題は、結果を入れた時刻と同じ。
	 * 結果を入れたのに、これがnullなら、台帳に書けなかったので、/setr でやり直せる
	 */
	paidAt: string | null;
}

export interface DitState {
	questions: DitQuestion[];
}

/** 議題の今の状態。open: 賭けられる。closed: 締め切ったが、結果がまだ。resolved: 結果が出た */
export type DitStatus = "open" | "closed" | "resolved";

/** 人が操作をやり直しても通らない理由(返事で伝える) */
export type DitProblem =
	| "notFound"
	| "closed"
	| "notAuthor"
	| "beforeDeadline"
	| "alreadyResolved";

export class DitError extends Error {
	readonly problem: DitProblem;
	/** alreadyResolved のときの、すでに入っている結果 */
	readonly result: DitSide | null;

	constructor(problem: DitProblem, result: DitSide | null = null) {
		super(`dit: ${problem}`);
		this.name = "DitError";
		this.problem = problem;
		this.result = result;
	}
}

export function emptyDitState(): DitState {
	return { questions: [] };
}

/** ledger/dit.json を読む。ファイルがなければ(null)、議題のない状態にする */
export function parseDitState(text: string | null): DitState {
	if (text === null || text.trim() === "") {
		return emptyDitState();
	}
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		throw new LedgerFormatError(`${DIT_PATH} がJSONとして読めません`);
	}
	if (!isRecord(data) || !Array.isArray(data.questions)) {
		throw new LedgerFormatError(`${DIT_PATH} に questions の配列がありません`);
	}
	return {
		questions: data.questions.map((value, index) => {
			const question = readQuestion(value);
			if (typeof question === "string") {
				throw new LedgerFormatError(
					`${DIT_PATH} の questions[${index}]: ${question}`,
				);
			}
			return question;
		}),
	};
}

export function formatDitState(state: DitState): string {
	return `${JSON.stringify(state, null, "\t")}\n`;
}

export function findQuestion(
	state: DitState,
	questionId: string,
): DitQuestion | undefined {
	return state.questions.find((q) => q.id === questionId);
}

export function questionStatus(question: DitQuestion, now: Date): DitStatus {
	if (question.result !== null) {
		return "resolved";
	}
	return now.getTime() >= Date.parse(question.betDeadline) ? "closed" : "open";
}

/** 議題を足す。同じIDの議題がもうあれば(書き込みをやり直したとき)、何もしないでnullを返す */
export function addQuestion(
	state: DitState,
	question: DitQuestion,
): DitState | null {
	if (findQuestion(state, question.id)) {
		return null;
	}
	return { questions: [...state.questions, question] };
}

export interface BetInput {
	questionId: string;
	userId: string;
	userName: string;
	side: DitSide;
	/** 賭ける dit。0なら、賭けを取り消す */
	amount: number;
	betAt: string;
}

export interface BetOutcome {
	/** 書き換えた状態。賭けが変わらないならnull */
	state: DitState | null;
	/** 書き換えた後の議題 */
	question: DitQuestion;
	/** 置き換えた(取り消した)前の賭け。初めてならnull */
	previous: DitBet | null;
}

/**
 * 賭ける。同じ人がもう賭けていたら、新しい賭けに置き換える(Yes から No に変えることもできる)。
 * amount が0なら、賭けを取り消す。締め切りの時刻(now で比べる)を過ぎていたら、DitError にする。
 */
export function placeBet(
	state: DitState,
	input: BetInput,
	now: Date,
): BetOutcome {
	const question = findQuestion(state, input.questionId);
	if (!question) {
		throw new DitError("notFound");
	}
	if (questionStatus(question, now) !== "open") {
		throw new DitError("closed");
	}
	const previous = question.bets.find((b) => b.userId === input.userId) ?? null;
	const others = question.bets.filter((b) => b.userId !== input.userId);
	const unchanged =
		input.amount === 0
			? previous === null
			: previous?.side === input.side && previous.amount === input.amount;
	if (unchanged) {
		return { state: null, question, previous };
	}
	const bets =
		input.amount === 0
			? others
			: [
					...others,
					{
						userId: input.userId,
						userName: input.userName,
						side: input.side,
						amount: input.amount,
						betAt: input.betAt,
					},
				];
	return replaceQuestion(state, { ...question, bets }, previous);
}

export interface ResolveOutcome {
	/** 書き換えた状態。同じ結果がもう入っていればnull */
	state: DitState | null;
	question: DitQuestion;
}

/**
 * 結果を入れる。入れられるのは議題を出した人だけで、締め切りの後だけ(結果の時刻より前でもよい)。
 * 同じ結果がもう入っていれば、何もしない(stateがnull)。違う結果が入っていれば、DitError にする。
 * やり取りのない議題(勝った人か負けた人がいない)は、台帳に書くものがないので、配当も済んだことにする。
 */
export function resolveQuestion(
	state: DitState,
	input: {
		questionId: string;
		userId: string;
		result: DitSide;
		resolvedAt: string;
	},
	now: Date,
): ResolveOutcome {
	const question = findQuestion(state, input.questionId);
	if (!question) {
		throw new DitError("notFound");
	}
	if (question.authorId !== input.userId) {
		throw new DitError("notAuthor");
	}
	if (question.result !== null) {
		if (question.result === input.result) {
			return { state: null, question };
		}
		throw new DitError("alreadyResolved", question.result);
	}
	if (questionStatus(question, now) === "open") {
		throw new DitError("beforeDeadline");
	}
	const resolved = {
		...question,
		result: input.result,
		resolvedAt: input.resolvedAt,
	};
	const { winners, losers } = computePayout(resolved);
	const exchanged = winners.length > 0 && losers.length > 0;
	return replaceQuestion(
		state,
		{ ...resolved, paidAt: exchanged ? null : input.resolvedAt },
		null,
	);
}

/** 配当を台帳に書いたことを記録する。もう記録してあれば、nullを返す */
export function markPaid(
	state: DitState,
	questionId: string,
	paidAt: string,
): ResolveOutcome {
	const question = findQuestion(state, questionId);
	if (!question) {
		throw new DitError("notFound");
	}
	if (question.paidAt !== null) {
		return { state: null, question };
	}
	return replaceQuestion(state, { ...question, paidAt }, null);
}

/**
 * その人が /setr で結果を入れられる議題。自分が出して締め切りを過ぎ、結果がまだのものと、
 * 結果は入れたが、配当を台帳に書けなかったもの(同じ結果で入れ直すと、書き直す)。結果の時刻の順に並べる
 */
export function resolvableQuestions(
	state: DitState,
	userId: string,
	now: Date,
): DitQuestion[] {
	return state.questions
		.filter(
			(q) =>
				q.authorId === userId &&
				(q.result === null
					? questionStatus(q, now) === "closed"
					: q.paidAt === null),
		)
		.sort((a, b) => Date.parse(a.resultAt) - Date.parse(b.resultAt));
}

/** 毎分の見回り(src/dit/tick.ts)で、締め切った議題と、結果の時刻になった議題 */
export interface DueOutcome {
	/** 締め切りと知らせの時刻を書いた状態。どちらもなければnull */
	state: DitState | null;
	/** 締め切ったので、メッセージのボタンを押せなくする議題 */
	toClose: DitQuestion[];
	/** 結果の時刻になったので、議題を出した人に知らせる議題 */
	toRemind: DitQuestion[];
}

/**
 * 締め切りや結果の時刻を過ぎて、まだ処理していない議題に、処理した時刻(stamp)を書く。
 * 書いてから処理するので、見回りが重なっても、同じ議題を二重に処理しない(先に書けたほうだけが処理する)。
 * 結果がもう入った議題は、締め切りも知らせもしない。
 */
export function claimDue(
	state: DitState,
	now: Date,
	stamp: string,
): DueOutcome {
	const toClose: DitQuestion[] = [];
	const toRemind: DitQuestion[] = [];
	const questions = state.questions.map((question) => {
		if (question.result !== null) {
			return question;
		}
		const close =
			question.closedAt === null &&
			now.getTime() >= Date.parse(question.betDeadline);
		const remind =
			question.remindedAt === null &&
			now.getTime() >= Date.parse(question.resultAt);
		if (!close && !remind) {
			return question;
		}
		const next = {
			...question,
			closedAt: close ? stamp : question.closedAt,
			remindedAt: remind ? stamp : question.remindedAt,
		};
		if (close) {
			toClose.push(next);
		}
		if (remind) {
			toRemind.push(next);
		}
		return next;
	});
	return {
		state: toClose.length + toRemind.length > 0 ? { questions } : null,
		toClose,
		toRemind,
	};
}

/** 知らせを送れなかった議題の、知らせた時刻を消して、次の見回りで送り直すようにする */
export function releaseReminders(
	state: DitState,
	questionIds: readonly string[],
	stamp: string,
): DitState | null {
	let changed = false;
	const questions = state.questions.map((question) => {
		if (questionIds.includes(question.id) && question.remindedAt === stamp) {
			changed = true;
			return { ...question, remindedAt: null };
		}
		return question;
	});
	return changed ? { questions } : null;
}

/** 負けた人1人から、勝った人1人への支払い */
export interface PayoutFlow {
	winner: DitBet;
	loser: DitBet;
	/** 払う dit(円の整数) */
	amount: number;
}

export interface Payout {
	winners: DitBet[];
	losers: DitBet[];
	/** 負けた側が賭けた dit の合計 */
	totalLost: number;
	/** 勝った側が賭けた dit の合計 */
	totalWon: number;
	/** 勝った人ごとの、受け取る dit(円の整数)。合計は、いつも totalLost と同じ。やり取りがなければ、どれも0 */
	gains: Map<string, number>;
	/** 負けた人から勝った人への支払い。負けた人ごとの合計は、その人が賭けた dit と同じ */
	flows: PayoutFlow[];
}

/**
 * 結果の出た議題の配当。負けた側が賭けた dit の合計を、勝った人に、賭けた dit に比例して分ける。
 * 勝った人の取り分(合計 × 賭けた dit ÷ 勝った側の合計)は1円で割り切れないことがあるので、
 * 最大剰余方式で円にする。まず全員の取り分を切り捨て、合計に足りない分を、切り捨てた端数の大きい人から
 * 1円ずつ足す(端数が同じなら、賭けた dit の多い人、先に賭けた人の順)。そのため、取り分の合計は、
 * 負けた側の合計とぴったり同じになり、精算で1円が消えたり増えたりしない。
 * 取り分を決めてから、負けた人(賭けた順)の dit を、勝った人(賭けた順)に順に割り当てて、支払いにする。
 * 勝った人か負けた人がいなければ、やり取りはない。
 */
export function computePayout(question: DitQuestion): Payout {
	if (question.result === null) {
		throw new Error(`結果の出ていない議題です: ${question.id}`);
	}
	const winners = question.bets.filter((b) => b.side === question.result);
	const losers = question.bets.filter((b) => b.side !== question.result);
	const totalLost = sumBets(losers);
	const totalWon = sumBets(winners);
	const gains = new Map(winners.map((w) => [w.userId, 0]));
	if (winners.length === 0 || losers.length === 0) {
		return { winners, losers, totalLost, totalWon, gains, flows: [] };
	}

	const lost = BigInt(totalLost);
	const won = BigInt(totalWon);
	const shares = winners.map((winner, index) => {
		const exact = lost * BigInt(winner.amount);
		return {
			winner,
			index,
			amount: Number(exact / won),
			remainder: exact % won,
		};
	});
	let shortage = totalLost - shares.reduce((sum, s) => sum + s.amount, 0);
	const byRemainder = [...shares].sort(
		(a, b) =>
			compareBigInt(b.remainder, a.remainder) ||
			b.winner.amount - a.winner.amount ||
			a.index - b.index,
	);
	// 足りない分は、切り捨てた端数の合計なので、勝った人数より少ない
	for (const share of byRemainder) {
		if (shortage === 0) {
			break;
		}
		share.amount += 1;
		shortage -= 1;
	}
	for (const share of shares) {
		gains.set(share.winner.userId, share.amount);
	}

	const flows: PayoutFlow[] = [];
	const rest = shares.map((s) => ({ winner: s.winner, amount: s.amount }));
	let next = 0;
	for (const loser of losers) {
		let owed = loser.amount;
		while (owed > 0) {
			const target = rest[next];
			if (!target) {
				throw new Error(`配当の割り当てが合いません: ${question.id}`);
			}
			const amount = Math.min(owed, target.amount);
			if (amount > 0) {
				flows.push({ winner: target.winner, loser, amount });
			}
			owed -= amount;
			target.amount -= amount;
			if (target.amount === 0) {
				next++;
			}
		}
	}
	return { winners, losers, totalLost, totalWon, gains, flows };
}

/**
 * 配当を、月の台帳に書く記録にする。負けた人から勝った人への支払い(computePayout の flows)ごとに1行で、
 * 勝った人を payer(おごった人)、負けた人を debtor(おごられた人)、払う dit を amount にする。
 * 額は円の整数にしてあるので、split は1。
 * IDは「dit-議題のID-負けた人のID-勝った人のID」なので、書き込みをやり直しても、二重には記録されない。
 * 勝った人か負けた人がいなければ、やり取りがないので、空の配列を返す。
 */
export function payoutEntries(
	question: DitQuestion,
	memoLimit: number,
): LedgerEntry[] {
	const { flows } = computePayout(question);
	if (flows.length === 0) {
		return [];
	}
	if (question.resolvedAt === null) {
		throw new Error(`結果を入れた時刻がありません: ${question.id}`);
	}
	const resolvedAt = question.resolvedAt;
	const memo = `dit: ${question.question}`.slice(0, memoLimit);
	return flows.map(({ winner, loser, amount }) => ({
		id: `dit-${question.id}-${loser.userId}-${winner.userId}`,
		recordedAt: resolvedAt,
		payerId: winner.userId,
		payerName: winner.userName,
		debtorId: loser.userId,
		debtorName: loser.userName,
		amount,
		split: 1,
		memo,
	}));
}

function sumBets(bets: readonly DitBet[]): number {
	return bets.reduce((sum, b) => sum + b.amount, 0);
}

function compareBigInt(a: bigint, b: bigint): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

function replaceQuestion(
	state: DitState,
	question: DitQuestion,
	previous: DitBet | null,
): { state: DitState; question: DitQuestion; previous: DitBet | null } {
	return {
		state: {
			questions: state.questions.map((q) =>
				q.id === question.id ? question : q,
			),
		},
		question,
		previous,
	};
}

/** dit.json の1つの議題を読む。正しくなければ、その理由を返す */
function readQuestion(value: unknown): DitQuestion | string {
	if (!isRecord(value)) {
		return "オブジェクトではありません";
	}
	for (const key of ["id", "authorId", "channelId", "messageId"] as const) {
		if (!isId(value[key])) {
			return `${key} には、DiscordのIDを書いてください`;
		}
	}
	for (const key of ["question", "authorName"] as const) {
		if (typeof value[key] !== "string") {
			return `${key} には、文字列を書いてください`;
		}
	}
	for (const key of ["createdAt", "betDeadline", "resultAt"] as const) {
		if (!isTime(value[key])) {
			return `${key} には、日時(例 2026-12-20T21:00:00+09:00)を書いてください`;
		}
	}
	for (const key of [
		"closedAt",
		"remindedAt",
		"resolvedAt",
		"paidAt",
	] as const) {
		if (value[key] != null && !isTime(value[key])) {
			return `${key} には、日時か null を書いてください`;
		}
	}
	const result = value.result ?? null;
	if (result !== null && !isSide(result)) {
		return 'result には、"yes"、"no"、null のどれかを書いてください';
	}
	if (result !== null && value.resolvedAt == null) {
		return "結果があるのに、resolvedAt がありません";
	}
	if (!Array.isArray(value.bets)) {
		return "bets には、賭けの配列を書いてください";
	}
	const bets: DitBet[] = [];
	for (const [index, bet] of value.bets.entries()) {
		const read = readBet(bet);
		if (typeof read === "string") {
			return `bets[${index}]: ${read}`;
		}
		if (bets.some((b) => b.userId === read.userId)) {
			return `bets[${index}]: 同じ人(${read.userId})の賭けが2つあります`;
		}
		bets.push(read);
	}
	return {
		id: value.id as string,
		question: value.question as string,
		authorId: value.authorId as string,
		authorName: value.authorName as string,
		createdAt: value.createdAt as string,
		betDeadline: value.betDeadline as string,
		resultAt: value.resultAt as string,
		channelId: value.channelId as string,
		messageId: value.messageId as string,
		bets,
		closedAt: (value.closedAt as string | null | undefined) ?? null,
		remindedAt: (value.remindedAt as string | null | undefined) ?? null,
		result: result as DitSide | null,
		resolvedAt: (value.resolvedAt as string | null | undefined) ?? null,
		paidAt: (value.paidAt as string | null | undefined) ?? null,
	};
}

function readBet(value: unknown): DitBet | string {
	if (!isRecord(value)) {
		return "オブジェクトではありません";
	}
	if (!isId(value.userId)) {
		return "userId には、DiscordのユーザーIDを書いてください";
	}
	if (!isSide(value.side)) {
		return 'side には、"yes" か "no" を書いてください';
	}
	const amount = value.amount;
	if (
		typeof amount !== "number" ||
		!Number.isSafeInteger(amount) ||
		amount < 1 ||
		amount > MAX_BET
	) {
		return `amount は1から${MAX_BET}までの整数にしてください`;
	}
	if (!isTime(value.betAt)) {
		return "betAt には、日時を書いてください";
	}
	return {
		userId: value.userId,
		userName: typeof value.userName === "string" ? value.userName : "",
		side: value.side,
		amount,
		betAt: value.betAt,
	};
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is string {
	return typeof value === "string" && /^\d+$/.test(value);
}

function isTime(value: unknown): value is string {
	return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function isSide(value: unknown): value is DitSide {
	return value === "yes" || value === "no";
}
