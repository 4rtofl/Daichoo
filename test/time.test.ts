import { describe, expect, it } from "vitest";
import {
	discordTimestamp,
	formatJst,
	isMonth,
	monthLabel,
	monthOf,
	parseJstDateTime,
	previousMonth,
	snowflakeToDate,
} from "../src/time.ts";
import { snowflakeAt } from "./helpers.ts";

describe("snowflakeToDate", () => {
	it("Discordの文書にあるIDから、作られた時刻を取り出す", () => {
		expect(snowflakeToDate("175928847299117063").toISOString()).toBe(
			"2016-04-30T11:18:25.796Z",
		);
	});

	it("テスト用に作ったIDとも、時刻が合う", () => {
		expect(snowflakeToDate(snowflakeAt("2026-11-13T13:38:58Z"))).toEqual(
			new Date("2026-11-13T13:38:58Z"),
		);
	});
});

describe("monthOf", () => {
	it("日本時間で月を決める", () => {
		// UTCでは10月31日だが、日本時間では11月1日の0時
		expect(monthOf(new Date("2026-10-31T15:00:00Z"))).toBe("2026-11");
		expect(monthOf(new Date("2026-10-31T14:59:59Z"))).toBe("2026-10");
	});
});

describe("previousMonth", () => {
	it("1月の前は、前の年の12月", () => {
		expect(previousMonth("2027-01")).toBe("2026-12");
		expect(previousMonth("2026-11")).toBe("2026-10");
	});

	it("形が正しくなければエラーにする", () => {
		expect(() => previousMonth("2026-13")).toThrowError();
	});
});

describe("ほかの日時の書き方", () => {
	it("日本時間のISO 8601で書く", () => {
		expect(formatJst(new Date("2026-11-13T13:38:58.123Z"))).toBe(
			"2026-11-13T22:38:58+09:00",
		);
	});

	it("月を表示用に書く", () => {
		expect(monthLabel("2026-01")).toBe("2026年1月");
	});

	it("月の形を確かめる", () => {
		expect(isMonth("2026-10")).toBe(true);
		expect(isMonth("2026-1")).toBe(false);
		expect(isMonth("2026-00")).toBe(false);
	});
});

describe("parseJstDateTime", () => {
	// 日本時間の2026年12月19日12時
	const now = new Date("2026-12-19T03:00:00Z");
	const iso = (text: string) => parseJstDateTime(text, now)?.toISOString();

	it("日本時間の日時として読む", () => {
		expect(iso("2026-12-20 21:00")).toBe("2026-12-20T12:00:00.000Z");
		expect(iso("2026/12/20 21:00")).toBe("2026-12-20T12:00:00.000Z");
		expect(iso("2026-12-20T21:00")).toBe("2026-12-20T12:00:00.000Z");
		expect(iso("2026-1-5 9:05")).toBe("2026-01-05T00:05:00.000Z");
	});

	it("全角の数字や記号でも読む", () => {
		expect(iso("１２／２０　２１：００")).toBe("2026-12-20T12:00:00.000Z");
	});

	it("年を省くと、今より後になる最初の年にする", () => {
		expect(iso("12/20 21:00")).toBe("2026-12-20T12:00:00.000Z");
		// 12月に1月の日付を入れたら、次の年
		expect(iso("1/5 12:00")).toBe("2027-01-05T03:00:00.000Z");
		// 今日でも、今より前の時刻なら、次の年
		expect(iso("12/19 11:00")).toBe("2027-12-19T02:00:00.000Z");
	});

	it("形が違うものや、ない日時は読まない", () => {
		expect(iso("2026-12-20")).toBeUndefined();
		expect(iso("21:00")).toBeUndefined();
		expect(iso("2026-02-30 12:00")).toBeUndefined();
		expect(iso("2026-12-20 24:00")).toBeUndefined();
		expect(iso("2026-13-01 12:00")).toBeUndefined();
		expect(iso("あした")).toBeUndefined();
	});
});

describe("discordTimestamp", () => {
	it("見る人の時間帯で表示される書式にする", () => {
		const date = new Date("2026-12-20T12:00:00Z");
		expect(discordTimestamp(date)).toBe("<t:1797768000:f>");
		expect(discordTimestamp(date, "R")).toBe("<t:1797768000:R>");
	});
});
