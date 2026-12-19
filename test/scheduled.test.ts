import { beforeEach, describe, expect, it } from "vitest";
import type { SettleResult } from "../src/ledger/settle.ts";
import { handleScheduled } from "../src/scheduled.ts";
import {
	CHANNEL_ID,
	createFakeFetch,
	DEBTOR,
	FakeDiscord,
	FakeGitHub,
	PAYER,
	REPOSITORY,
	testEnv,
} from "./helpers.ts";

const HEADER =
	"id\trecorded_at\tpayer_id\tpayer_name\tdebtor_id\tdebtor_name\tamount\tsplit\tmemo";

let github: FakeGitHub;
let discord: FakeDiscord;

beforeEach(() => {
	github = new FakeGitHub();
	discord = new FakeDiscord();
});

function run(scheduledTime = "2026-12-01T00:17:00Z") {
	const { fetch, requests } = createFakeFetch(github, discord);
	const result = handleScheduled(
		{ scheduledTime: Date.parse(scheduledTime), cron: "17 0 1 * *" },
		testEnv("00"),
		fetch,
	) as Promise<SettleResult>;
	return { result, requests };
}

function setChannel() {
	github.setFile(
		"ledger/settings.json",
		JSON.stringify({ settlementChannel: { id: CHANNEL_ID, name: "精算" } }),
	);
}

describe("handleScheduled", () => {
	it("GitHubの台帳から前の月を精算して、設定したチャンネルに送る", async () => {
		setChannel();
		github.setFile(
			"ledger/2026-11.tsv",
			`${HEADER}\n1\tt\t${PAYER.id}\tama\t${DEBTOR.id}\tbee\t1200\t1\t\n`,
		);
		github.setFile(
			"ledger/2026-12.tsv",
			`${HEADER}\n2\tt\t${PAYER.id}\tama\t${DEBTOR.id}\tbee\t999\t1\t\n`,
		);

		const { result, requests } = run();

		expect((await result).month).toBe("2026-11");
		expect(discord.messages).toHaveLength(1);
		expect(discord.messages[0]?.channelId).toBe(CHANNEL_ID);
		const embeds = discord.messages[0]?.body.embeds as
			| { url?: string; fields?: { name: string; value: string }[] }[]
			| undefined;
		const embed = embeds?.[0];
		expect(embed?.fields?.[0]).toEqual({
			name: "bee",
			value: "ama へ 1,200円",
			inline: false,
		});
		// 精算に使った版(読む前に調べたコミット)の台帳を指す
		expect(embed?.url).toBe(
			`https://github.com/${REPOSITORY}/blob/${github.headSha}/ledger/2026-11.tsv`,
		);
		// 台帳も、そのコミットの版を読む
		const ledgerRead = requests.find((r) => r.url.includes("/contents/"));
		expect(ledgerRead?.url).toContain(`?ref=${github.headSha}`);
	});

	it("予定の時刻で月を決める(日本時間の1日なら、UTCではまだ前の月の日でも)", async () => {
		setChannel();
		const { result } = run("2026-11-30T15:30:00Z");
		expect((await result).month).toBe("2026-11");
	});

	it("送り先が設定されていなければ、失敗にする", async () => {
		const { result } = run();
		await expect(result).rejects.toThrowError(/\/channel/);
		expect(discord.messages).toHaveLength(0);
	});

	it("GitHubが読めなければ、失敗にする", async () => {
		github.failing = true;
		const { result } = run();
		await expect(result).rejects.toThrowError();
		expect(discord.messages).toHaveLength(0);
	});
});
