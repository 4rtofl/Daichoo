import { beforeEach, describe, expect, it, vi } from "vitest";
import { type DitQuestion, formatDitState } from "../src/dit/state.ts";
import { COMMANDS } from "../src/interactions/commands.ts";
import { isJustDeployed } from "../src/interactions/register.ts";
import { handleScheduled } from "../src/scheduled.ts";
import {
	CHANNEL_ID,
	createFakeFetch,
	FakeDiscord,
	FakeGitHub,
	PAYER,
	testEnv,
} from "./helpers.ts";

/** Workerの版を作った時刻(日本時間の12月19日21時40分) */
const DEPLOYED_AT = "2026-12-19T12:40:00.000Z";

let github: FakeGitHub;
let discord: FakeDiscord;

beforeEach(() => {
	github = new FakeGitHub();
	discord = new FakeDiscord();
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
});

/** DEPLOYED_AT に作った版で、毎分の見回りを、その時刻(UTC)の予定として動かす */
function minuteTick(scheduledTime: string): Promise<unknown> {
	const { fetch } = createFakeFetch(github, discord);
	return handleScheduled(
		{ scheduledTime: Date.parse(scheduledTime), cron: "* * * * *" },
		{
			...testEnv("00"),
			CF_VERSION_METADATA: { id: "version-1", tag: "", timestamp: DEPLOYED_AT },
		},
		fetch,
	);
}

/** 登録されるはずのコマンドの一覧(JSONにしたもの) */
const EXPECTED = JSON.parse(JSON.stringify(COMMANDS));

describe("デプロイした直後のコマンドの登録", () => {
	it("版を作ってから30分のあいだは、毎分の見回りのたびに、コマンドの一覧を丸ごと登録する", async () => {
		await minuteTick("2026-12-19T12:41:00Z");
		await minuteTick("2026-12-19T13:09:00Z");
		expect(discord.commandRegistrations).toEqual([EXPECTED, EXPECTED]);
		expect(EXPECTED.map((c: { name: string }) => c.name)).toContain("setq");
	});

	it("30分を過ぎたら、登録しない", async () => {
		await minuteTick("2026-12-19T13:10:00Z");
		expect(discord.commandRegistrations).toEqual([]);
	});

	it("毎月の精算では、登録しない", async () => {
		const { fetch } = createFakeFetch(github, discord);
		await handleScheduled(
			{ scheduledTime: Date.parse("2026-12-19T12:41:00Z"), cron: "17 0 1 * *" },
			{
				...testEnv("00"),
				CF_VERSION_METADATA: {
					id: "version-1",
					tag: "",
					timestamp: DEPLOYED_AT,
				},
			},
			fetch,
		).catch(() => {});
		expect(discord.commandRegistrations).toEqual([]);
	});

	it("登録に失敗しても、dit の見回りは最後までして、その回を失敗にする", async () => {
		const question: DitQuestion = {
			id: "1577000000000000001",
			question: "明日は雪が降る?",
			authorId: PAYER.id,
			authorName: "ama",
			createdAt: "2026-12-19T12:00:00+09:00",
			betDeadline: "2026-12-19T21:41:00+09:00",
			resultAt: "2026-12-21T12:00:00+09:00",
			channelId: CHANNEL_ID,
			messageId: "800000000000000099",
			bets: [],
			closedAt: null,
			remindedAt: null,
			result: null,
			resolvedAt: null,
			paidAt: null,
		};
		github.setFile(
			"ledger/dit.json",
			formatDitState({ questions: [question] }),
		);
		discord.registerStatus = 500;

		await expect(minuteTick("2026-12-19T12:41:00Z")).rejects.toThrow();
		// 締め切りは、書いてある
		expect(github.commits).toHaveLength(1);
		expect(discord.messageEdits).toHaveLength(1);
	});
});

describe("isJustDeployed", () => {
	const version = { id: "v", tag: "", timestamp: DEPLOYED_AT };

	it("版を作る前の予定の見回りでも、直後として扱う", () => {
		expect(isJustDeployed(version, new Date("2026-12-19T12:39:00Z"))).toBe(
			true,
		);
	});

	it("版を作った時刻が読めなければ、直後として扱わない", () => {
		expect(
			isJustDeployed(
				{ ...version, timestamp: "" },
				new Date("2026-12-19T12:41:00Z"),
			),
		).toBe(false);
	});
});
