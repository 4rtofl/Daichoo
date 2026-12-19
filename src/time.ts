/*
 * 日時の扱い。台帳は日本時間で月を区切る。
 * 日本には夏時間がないので、UTCとの差は常に9時間として計算する。
 */

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** DiscordのID(snowflake)の時刻の起点(2015-01-01T00:00:00Z) */
const DISCORD_EPOCH_MS = 1420070400000n;

/** 「2026-11」の形の月 */
const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** DiscordのIDから、IDが作られた時刻を取り出す。InteractionのIDなら、コマンドが実行された時刻になる */
export function snowflakeToDate(id: string): Date {
	return new Date(Number((BigInt(id) >> 22n) + DISCORD_EPOCH_MS));
}

/** 日本時間での年と月を「2026-11」の形で返す */
export function monthOf(date: Date): string {
	const jst = new Date(date.getTime() + JST_OFFSET_MS);
	return formatMonth(jst.getUTCFullYear(), jst.getUTCMonth() + 1);
}

/** 「2026-11」の形になっているか */
export function isMonth(text: string): boolean {
	return MONTH_PATTERN.test(text);
}

/** 前の月。「2026-01」なら「2025-12」 */
export function previousMonth(month: string): string {
	const { year, monthNumber } = parseMonth(month);
	return monthNumber === 1
		? formatMonth(year - 1, 12)
		: formatMonth(year, monthNumber - 1);
}

/** Discordに表示する月の書き方。「2026-11」なら「2026年11月」 */
export function monthLabel(month: string): string {
	const { year, monthNumber } = parseMonth(month);
	return `${year}年${monthNumber}月`;
}

/** 日本時間のISO 8601の形で書く(例: 2026-11-13T22:38:58+09:00) */
export function formatJst(date: Date): string {
	const jst = new Date(date.getTime() + JST_OFFSET_MS);
	return jst.toISOString().replace(/\.\d{3}Z$/, "+09:00");
}

/**
 * 人が入れた日本時間の日時を読む。読めなければnullを返す。
 * 「2026-12-20 21:00」「2026/12/20 21:00」「12/20 21:00」の形を受け付ける。全角の数字や記号でもよい。
 * 年を省くと、now(日本時間)の年にし、それがnowより前なら次の年にする(12月に「1/5 12:00」と入れたら翌年の1月5日)。
 * 2月30日のような、ない日付は読めないものとする。
 */
export function parseJstDateTime(text: string, now: Date): Date | null {
	const match =
		/^(?:(\d{4})[-/])?(\d{1,2})[-/](\d{1,2})(?:\s+|T)(\d{1,2}):(\d{2})$/.exec(
			text.normalize("NFKC").trim(),
		);
	if (!match) {
		return null;
	}
	const [, year, month, day, hour, minute] = match.map(Number);
	if (
		month === undefined ||
		day === undefined ||
		hour === undefined ||
		minute === undefined ||
		hour > 23 ||
		minute > 59
	) {
		return null;
	}
	const build = (y: number): Date | null => {
		const jst = new Date(Date.UTC(y, month - 1, day, hour, minute));
		// Date.UTC は、2月30日を3月2日のように繰り上げるので、繰り上がったら読めないものとする
		if (jst.getUTCMonth() !== month - 1 || jst.getUTCDate() !== day) {
			return null;
		}
		return new Date(jst.getTime() - JST_OFFSET_MS);
	};
	if (match[1] !== undefined && year !== undefined) {
		return build(year);
	}
	const thisYear = new Date(now.getTime() + JST_OFFSET_MS).getUTCFullYear();
	const candidate = build(thisYear);
	return candidate !== null && candidate >= now
		? candidate
		: build(thisYear + 1);
}

/** Discordの書式で、見る人の時間帯で表示される日時(例 <t:1766232000:f>)。styleは f(日時)、R(何分後など) */
export function discordTimestamp(date: Date, style: "f" | "R" = "f"): string {
	return `<t:${Math.floor(date.getTime() / 1000)}:${style}>`;
}

function parseMonth(month: string): { year: number; monthNumber: number } {
	const match = MONTH_PATTERN.exec(month);
	if (!match) {
		throw new Error(`月は「2026-11」の形で指定してください: ${month}`);
	}
	return { year: Number(match[1]), monthNumber: Number(match[2]) };
}

function formatMonth(year: number, monthNumber: number): string {
	return `${year}-${String(monthNumber).padStart(2, "0")}`;
}
