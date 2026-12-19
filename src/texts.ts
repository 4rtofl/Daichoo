import type { DitSide } from "./dit/state.ts";
import { discordTimestamp, monthLabel } from "./time.ts";

/*
 * Discordに表示する文言。言い回しを変えるときは、ここを直す。
 */

/** 金額の書き方。1200なら「1,200円」 */
export function formatYen(amount: number): string {
	return `${amount.toLocaleString("ja-JP")}円`;
}

/** スラッシュコマンドの説明(コマンドの名前は src/interactions/commands.ts) */
export const COMMAND_TEXTS = {
	ogori: {
		description: "おごった相手と金額の記録",
		user: "おごった相手",
		amount: "金額(円)",
		memo: "何をおごったか(省略できる)",
	},
	warikan: {
		description: "自分が払った割り勘の記録(自分も含めて人数で割る)",
		amount: "払った金額(円)。割る前の合計",
		user: (n: number) =>
			n === 1 ? "割り勘した相手" : `割り勘した相手(${n}人目。省略できる)`,
		memo: "何の割り勘か(省略できる)",
	},
	channel: {
		description: "毎月の精算の結果を送るチャンネルの設定(サーバー管理者用)",
		channel: "精算の結果を送るチャンネル",
	},
	seisan: {
		description: "今の時点の精算の結果を、自分だけに表示",
		month: "見る月(例 2026-10)。省略すると今月",
	},
	setq: {
		description:
			"Yes か No で答えが出る議題を出し、dit を賭けてもらう(1 dit = 1円)",
		question: "議題(Yes か No で答えられる問い)",
		deadline: "賭けの締め切り(日本時間。例 2026-12-20 21:00、12/20 21:00)",
		resultAt: "結果が出る日時(日本時間。例 2026-12-21 12:00)",
	},
	setr: {
		description:
			"自分が出した議題の結果の入力(負けた側の dit を、勝った人で賭けた額に比例して分ける)",
		result: "結果",
		question: "結果を入れる議題(締め切りを過ぎた自分の議題が1つだけなら省ける)",
	},
} as const;

/** /ogori の返事 */
export const OGORI_TEXTS = {
	recorded: (entry: {
		payerId: string;
		debtorId: string;
		amount: number;
		memo: string;
	}) =>
		`<@${entry.payerId}> が <@${entry.debtorId}> に **${formatYen(entry.amount)}** おごりました${entry.memo ? `(${entry.memo})` : ""}。台帳に記録しました。`,
	failed:
		"台帳に記録できませんでした。少し待ってから、もう一度 /ogori を実行してください。",
	brokenLedger: (path: string, detail: string) =>
		`台帳のファイル ${path} の書き方が正しくないため、記録できませんでした(${detail})。GitHubでファイルを直してから、もう一度 /ogori を実行してください。`,
	self: "自分へのおごりは記録できません。",
	bot: "Botへのおごりは記録できません。",
	invalidAmount: (max: number) =>
		`金額は、1円から${formatYen(max)}までの整数で指定してください。`,
} as const;

/** /warikan の返事 */
export const WARIKAN_TEXTS = {
	/**
	 * 記録した割り勘。shareは1人分を偶数丸めした額で、exactがfalseなら割り切れていない。
	 * 例「<@A> が <@B>、<@C> と 3,000円を3人で割り勘しました。1人あたり1,000円です。」
	 */
	recorded: (record: {
		payerId: string;
		debtorIds: readonly string[];
		amount: number;
		split: number;
		share: number;
		exact: boolean;
		memo: string;
	}) =>
		`<@${record.payerId}> が ${record.debtorIds.map((id) => `<@${id}>`).join("、")} と **${formatYen(record.amount)}** を${record.split}人で割り勘しました${record.memo ? `(${record.memo})` : ""}。` +
		(record.exact
			? `1人あたり${formatYen(record.share)}です。`
			: `1人あたり約${formatYen(record.share)}です(1円未満の端数は、月末の精算でまとめて丸めます)。`) +
		"台帳に記録しました。",
	failed:
		"台帳に記録できませんでした。少し待ってから、もう一度 /warikan を実行してください。",
	brokenLedger: (path: string, detail: string) =>
		`台帳のファイル ${path} の書き方が正しくないため、記録できませんでした(${detail})。GitHubでファイルを直してから、もう一度 /warikan を実行してください。`,
	noOthers:
		"自分のほかに、割り勘した相手を1人以上選んでください。自分は選ばなくても人数に入ります。",
	bot: "Botとは割り勘できません。",
	invalidAmount: (max: number) =>
		`金額は、1円から${formatYen(max)}までの整数で指定してください。`,
} as const;

/** /channel の返事と、送り先のチャンネルへのお知らせ */
export const CHANNEL_TEXTS = {
	saved: (channelId: string) =>
		`毎月の精算の結果を、<#${channelId}> に送るように設定しました。`,
	notWritable: (channelId: string) =>
		`<#${channelId}> にメッセージを送れませんでした。このチャンネルで、Botに「チャンネルを見る」「メッセージを送信」「埋め込みリンク」の権限があるか確かめてください。`,
	failed:
		"設定を保存できませんでした。少し待ってから、もう一度 /channel を実行してください。",
	noticeTitle: "精算の結果の送り先",
	noticeDescription: (userId: string) =>
		`毎月1日に、前の月の精算の結果をこのチャンネルに送ります。\n設定した人: <@${userId}>`,
} as const;

/** /seisan の返事(精算の結果そのものは SETTLEMENT_TEXTS) */
export const SEISAN_TEXTS = {
	invalidMonth: "月は「2026-10」の形で指定してください。",
	futureMonth: "まだ始まっていない月の精算は表示できません。",
	failed:
		"台帳を読めませんでした。少し待ってから、もう一度 /seisan を実行してください。",
	brokenLedger: (path: string, detail: string) =>
		`台帳のファイル ${path} の書き方が正しくないため、精算できませんでした(${detail})。GitHubでファイルを直してください。`,
} as const;

/** dit の量の書き方。1200なら「1,200 dit」 */
export function formatDit(amount: number): string {
	return `${amount.toLocaleString("ja-JP")} dit`;
}

/** Discordのメッセージへのリンク */
export function messageUrl(
	guildId: string,
	channelId: string,
	messageId: string,
): string {
	return `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
}

type Side = DitSide;

const SIDE_LABELS: Record<Side, string> = { yes: "Yes", no: "No" };

/** 結果の出た議題の、配当の説明に使う数 */
export interface PayoutSummary {
	result: Side;
	winnerCount: number;
	loserCount: number;
	totalLost: number;
	/** 勝った人ごとの、受け取る dit(円の整数)。やり取りがなければ空 */
	gains: { userId: string; amount: number }[];
}

/** 結果の知らせと /setr の返事に並べる、受け取る人の数の上限。超える分は「ほか N人」とまとめる */
const MAX_LISTED_GAINS = 20;

/** /setq と、議題のメッセージ(Yes と No のボタン付きの埋め込み)、賭けのモーダル、/setr の返事 */
export const DIT_TEXTS = {
	side: (side: Side) => SIDE_LABELS[side],
	// /setq
	emptyQuestion: "議題の文を入れてください。",
	invalidDateTime: (name: string) =>
		`${name}は「2026-12-20 21:00」や「12/20 21:00」の形で、日本時間で入れてください。`,
	deadlineLabel: "締め切り",
	resultAtLabel: "結果が出る日時",
	deadlinePassed: "締め切りの日時が、もう過ぎています。",
	resultBeforeDeadline:
		"結果が出る日時は、締め切りと同じか、それより後にしてください。",
	tooFar: "日時は、今から1年以内にしてください。",
	noChannel: "このチャンネルでは議題を出せません。",
	notWritable:
		"このチャンネルに議題を送れませんでした。このチャンネルで、Botに「チャンネルを見る」「メッセージを送信」「埋め込みリンク」の権限があるか確かめてください。",
	created: (url: string) => `議題を出しました。${url}`,
	setqFailed:
		"議題を保存できませんでした。少し待ってから、もう一度 /setq を実行してください。",
	/** retryは、直した後にすること(例「もう一度 /setq を実行してください」) */
	brokenFile: (path: string, detail: string, retry: string) =>
		`${path} の書き方が正しくないため、処理できませんでした(${detail})。GitHubでファイルを直してから、${retry}。`,

	// 議題のメッセージ
	openDescription: (authorId: string) =>
		`<@${authorId}> が出した議題です。Yes か No のボタンを押して、賭ける dit を入れてください。賭け直すと、前の賭けと置き換わります。`,
	closedDescription: (authorId: string, resultAt: Date) =>
		`賭けは締め切りました。結果は ${discordTimestamp(resultAt)} に、<@${authorId}> が入れます。`,
	resolvedDescription: (summary: PayoutSummary) =>
		`結果は **${SIDE_LABELS[summary.result]}** でした。${payoutSentence(summary)}`,
	timeValue: (date: Date) =>
		`${discordTimestamp(date)}(${discordTimestamp(date, "R")})`,
	sideField: (side: Side, count: number, total: number, won?: boolean) =>
		`${SIDE_LABELS[side]}${won === undefined ? "" : won ? "(勝ち)" : "(負け)"} ${count}人・${formatDit(total)}`,
	noBets: "まだいません",
	betLine: (userId: string, amount: number) =>
		`<@${userId}> ${formatDit(amount)}`,
	/** 結果の出た議題の、1人の賭けと増減。changeは「+250 dit」「−500 dit」の形 */
	resolvedBetLine: (userId: string, amount: number, change: string) =>
		`<@${userId}> ${formatDit(amount)}(${change})`,
	gain: (amount: number) => `+${formatDit(amount)}`,
	loss: (amount: number) => `−${formatDit(amount)}`,
	moreBets: (count: number) => `ほか ${count}人`,
	footer:
		"1 dit = 1円。負けた側が賭けた dit を、勝った人に賭けた額に比例して分け、結果を入れた月の精算に入れます",

	// 賭けのモーダル
	modalTitle: (side: Side) => `${SIDE_LABELS[side]} に賭ける`,
	amountLabel: "賭ける dit(1 dit = 1円)",
	amountDescription: (max: number) =>
		`1から${max.toLocaleString("ja-JP")}までの整数。0 を入れると、賭けを取り消します`,
	amountPlaceholder: "100",

	// 賭けの返事
	invalidAmount: (max: number) =>
		`賭ける dit は、0から${max.toLocaleString("ja-JP")}までの整数で入れてください(0 は取り消し)。`,
	placed: (question: string, side: Side, amount: number) =>
		`「${question}」の ${SIDE_LABELS[side]} に ${formatDit(amount)} 賭けました。`,
	changed: (
		question: string,
		previous: { side: Side; amount: number },
		side: Side,
		amount: number,
	) =>
		`「${question}」の賭けを、${SIDE_LABELS[previous.side]} ${formatDit(previous.amount)} から ${SIDE_LABELS[side]} ${formatDit(amount)} に変えました。`,
	cancelled: (question: string, previous: { side: Side; amount: number }) =>
		`「${question}」の賭け(${SIDE_LABELS[previous.side]} ${formatDit(previous.amount)})を取り消しました。`,
	unchanged: (question: string) =>
		`「${question}」の賭けは、変わっていません。`,
	notBetting: (question: string) => `「${question}」には、まだ賭けていません。`,
	betClosed: "この議題の賭けは、もう締め切りました。",
	questionNotFound: "議題が見つかりません。",
	betFailed:
		"賭けを記録できませんでした。少し待ってから、もう一度ボタンを押してください。",

	// 結果の時刻の知らせ(議題を出した人へのメンション付き)
	reminder: (authorId: string, question: string, url: string) =>
		`<@${authorId}> 議題「${question}」の結果が出る時刻になりました。/setrコマンドで結果を入力してください。\n${url}`,

	// /setr
	noCandidates:
		"結果を入れられる議題がありません。結果を入れられるのは、自分が出して、締め切りを過ぎた議題です。",
	multipleCandidates:
		"結果を入れられる議題が複数あります。question で議題を選んでください。",
	notAuthor: "結果を入れられるのは、議題を出した人だけです。",
	beforeDeadline: "まだ締め切り前なので、結果を入れられません。",
	alreadyResolved: (result: Side) =>
		`この議題の結果は、もう ${SIDE_LABELS[result]} と入っています。直すときは、GitHubで ledger/dit.json と台帳を直してください。`,
	alreadyRecorded: (question: string, result: Side) =>
		`「${question}」の結果は、もう ${SIDE_LABELS[result]} と記録してあります。`,
	resolved: (question: string, summary: PayoutSummary, month: string) =>
		`「${question}」の結果を ${SIDE_LABELS[summary.result]} と記録しました。${payoutSentence(summary)}${gainsSentence(summary, month)}`,
	announcement: (
		authorId: string,
		question: string,
		summary: PayoutSummary,
		month: string,
		url: string,
	) =>
		`<@${authorId}> が議題「${question}」の結果を入れました。結果は **${SIDE_LABELS[summary.result]}** です。${payoutSentence(summary)}${gainsSentence(summary, month)}\n${url}`,
	setrFailed:
		"結果を記録できませんでした。少し待ってから、もう一度、同じ結果で /setr を実行してください。",
	payoutBrokenLedger: (path: string, detail: string) =>
		`結果は記録しましたが、台帳のファイル ${path} の書き方が正しくないため、配当を書けませんでした(${detail})。GitHubでファイルを直してから、もう一度、同じ結果で /setr を実行してください。`,
} as const;

/** 受け取る人と額。例「受け取るのは <@A> 300 dit、<@B> 100 dit で、2026年12月の精算に入ります。」 */
function gainsSentence(summary: PayoutSummary, month: string): string {
	if (summary.gains.length === 0) {
		return "";
	}
	const listed = summary.gains
		.slice(0, MAX_LISTED_GAINS)
		.map((g) => `<@${g.userId}> ${formatDit(g.amount)}`);
	const rest = summary.gains.length - listed.length;
	return `受け取るのは ${listed.join("、")}${rest > 0 ? ` ほか ${rest}人` : ""} で、${monthLabel(month)}の精算に入ります。`;
}

/** 配当の説明。例「No に賭けた 400 dit を、Yes に賭けた2人で、賭けた額に比例して分けました。」 */
function payoutSentence(summary: PayoutSummary): string {
	const winner = SIDE_LABELS[summary.result];
	const loser = SIDE_LABELS[summary.result === "yes" ? "no" : "yes"];
	if (summary.winnerCount === 0 && summary.loserCount === 0) {
		return "賭けた人がいないので、dit のやり取りはありません。";
	}
	if (summary.winnerCount === 0) {
		return `${winner} に賭けた人がいないので、dit のやり取りはありません。`;
	}
	if (summary.loserCount === 0) {
		return `${loser} に賭けた人がいないので、dit のやり取りはありません。`;
	}
	return `${loser} に賭けた ${formatDit(summary.totalLost)} を、${winner} に賭けた${summary.winnerCount}人で、賭けた額に比例して分けました。`;
}

/** どのコマンドにも共通の返事 */
export const COMMON_TEXTS = {
	wrongGuild: "このサーバーでは使えません。",
	unknownCommand: "このコマンドには対応していません。",
	invalidOptions:
		"コマンドの入力を読み取れませんでした。もう一度実行してください。",
	error:
		"うまく処理できませんでした。少し待ってから、もう一度実行してください。",
} as const;

/**
 * 毎月の精算の結果(埋め込み)。人ごとのFieldのタイトルに表示名、値に支払いを1行ずつ書く。
 * 例: タイトル「あま」、値「びー へ 1,000円」
 */
export const SETTLEMENT_TEXTS = {
	title: (month: string) => `${monthLabel(month)}の精算`,
	continuedTitle: (month: string) => `${monthLabel(month)}の精算(続き)`,
	/** 終わっていない月を /seisan で見たときに、タイトルの後ろに付ける */
	inProgressSuffix: "(途中)",
	/** 終わっていない月を /seisan で見たときに、Fieldの上に書く前置き */
	inProgressIntro:
		"今日までの記録で精算すると、次のとおりです。月末までの記録で変わります。",
	/** 1つの支払い。toNameは支払う相手の表示名 */
	transfer: (toName: string, amount: number) =>
		`${toName} へ ${formatYen(amount)}`,
	/** 支払う相手がいない人のFieldの値 */
	noPayment: "支払いなし",
	/** 支払いが多くて、1人分が1つのFieldに収まらないときの、2つ目からのタイトル */
	continuedField: (name: string) => `${name}(続き)`,
	noEntries: "この月の記録はありません。",
	footer: (entryCount: number, total: number) =>
		`記録 ${entryCount}件、合計 ${formatYen(total)}`,
} as const;
