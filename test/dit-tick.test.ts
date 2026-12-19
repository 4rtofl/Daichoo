import type { APIEmbed } from "discord-api-types/v10";
import { beforeEach, describe, expect, it } from "vitest";
import {
	type DitQuestion,
	formatDitState,
	parseDitState,
} from "../src/dit/state.ts";
import type { DitTickResult } from "../src/dit/tick.ts";
import { handleScheduled } from "../src/scheduled.ts";
import {
	CHANNEL_ID,
	createFakeFetch,
	FakeDiscord,
	FakeGitHub,
	GUILD_ID,
	PAYER,
	testEnv,
} from "./helpers.ts";

const DIT_PATH = "ledger/dit.json";
const MESSAGE_ID = "800000000000000099";

let github: FakeGitHub;
let discord: FakeDiscord;

beforeEach(() => {
	github = new FakeGitHub();
	discord = new FakeDiscord();
});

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

function seed(...questions: DitQuestion[]) {
	github.setFile(DIT_PATH, formatDitState({ questions }));
}

function saved(): DitQuestion[] {
	return parseDitState(github.content(DIT_PATH) ?? null).questions;
}

/** 毎分の見回りを、その時刻(UTC)の予定として動かす */
function tick(scheduledTime: string): Promise<DitTickResult> {
	const { fetch } = createFakeFetch(github, discord);
	return handleScheduled(
		{ scheduledTime: Date.parse(scheduledTime), cron: "* * * * *" },
		testEnv("00"),
		fetch,
	) as Promise<DitTickResult>;
}

describe("毎分の見回り", () => {
	it("議題がなければ、何も書かない", async () => {
		expect(await tick("2026-12-20T12:00:00Z")).toEqual({
			closed: [],
			reminded: [],
		});
		expect(github.commits).toHaveLength(0);
		expect(discord.messages).toHaveLength(0);
	});

	it("締め切りの分に、議題のメッセージのボタンを押せなくする。2回目からは何もしない", async () => {
		seed(question());
		// 締め切り(日本時間の21時)の1分前は、まだ何もしない
		await tick("2026-12-20T11:59:00Z");
		expect(github.commits).toHaveLength(0);

		const result = await tick("2026-12-20T12:00:00Z");
		expect(result).toEqual({ closed: [question().id], reminded: [] });
		expect(saved()[0]?.closedAt).toBe("2026-12-20T21:00:00+09:00");
		expect(github.commits[0]?.message.split("\n")[0]).toBe(
			"dit: 「明日は雪が降る?」の賭けを締め切る",
		);
		expect(discord.messageEdits).toHaveLength(1);
		const edit = discord.messageEdits[0];
		expect([edit?.channelId, edit?.messageId]).toEqual([
			CHANNEL_ID,
			MESSAGE_ID,
		]);
		expect(
			(edit?.body.embeds as APIEmbed[] | undefined)?.[0]?.description,
		).toContain("賭けは締め切りました");
		expect(JSON.stringify(edit?.body.components)).not.toContain(
			'"disabled":false',
		);
		expect(discord.messages).toHaveLength(0);

		await tick("2026-12-20T12:01:00Z");
		expect(github.commits).toHaveLength(1);
		expect(discord.messageEdits).toHaveLength(1);
	});

	it("結果の時刻に、議題を出した人にメンションして、/setr で結果を入れるよう知らせる", async () => {
		seed(question({ closedAt: "2026-12-20T21:00:00+09:00" }));
		const result = await tick("2026-12-21T03:00:00Z");

		expect(result.reminded).toEqual([question().id]);
		expect(discord.messages).toEqual([
			{
				channelId: CHANNEL_ID,
				body: {
					content: `<@${PAYER.id}> 議題「明日は雪が降る?」の結果が出る時刻になりました。/setrコマンドで結果を入力してください。\nhttps://discord.com/channels/${GUILD_ID}/${CHANNEL_ID}/${MESSAGE_ID}`,
					allowed_mentions: { users: [PAYER.id] },
				},
			},
		]);
		expect(saved()[0]?.remindedAt).toBe("2026-12-21T12:00:00+09:00");

		await tick("2026-12-21T03:01:00Z");
		expect(discord.messages).toHaveLength(1);
	});

	it("結果がもう入っていれば、締め切りも知らせもしない", async () => {
		seed(
			question({
				result: "yes",
				resolvedAt: "2026-12-20T22:00:00+09:00",
				paidAt: "2026-12-20T22:00:00+09:00",
			}),
		);
		await tick("2026-12-21T03:00:00Z");
		expect(github.commits).toHaveLength(0);
		expect(discord.messages).toHaveLength(0);
		expect(discord.messageEdits).toHaveLength(0);
	});

	it("Discordの不調で知らせを送れなければ、次の見回りで送り直す", async () => {
		seed(question({ closedAt: "2026-12-20T21:00:00+09:00" }));
		discord.createStatus = 500;
		await tick("2026-12-21T03:00:00Z");
		expect(saved()[0]?.remindedAt).toBeNull();

		discord.createStatus = 200;
		await tick("2026-12-21T03:01:00Z");
		expect(discord.messages).toHaveLength(1);
		expect(saved()[0]?.remindedAt).toBe("2026-12-21T12:01:00+09:00");
	});

	it("Botがチャンネルに送れなければ、あきらめる(毎分送り直さない)", async () => {
		seed(question({ closedAt: "2026-12-20T21:00:00+09:00" }));
		discord.createStatus = 403;
		await tick("2026-12-21T03:00:00Z");
		expect(saved()[0]?.remindedAt).toBe("2026-12-21T12:00:00+09:00");
	});
});
