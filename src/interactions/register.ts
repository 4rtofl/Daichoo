import type { DiscordApi } from "../discord/api.ts";
import type { VersionMetadata } from "../env.ts";
import { COMMANDS } from "./commands.ts";

/*
 * スラッシュコマンド(commands.ts の COMMANDS)の登録。
 * Workerは、デプロイした直後の毎分の見回り(src/scheduled.ts)で、自分でコマンドを登録する。
 * 登録には、Workerのシークレットの DISCORD_APPLICATION_ID と DISCORD_BOT_TOKEN を使うので、手元にトークンは要らない。
 * 手で登録するときは、pnpm register-commands(scripts/register-commands.ts)を使う。
 */

/**
 * Workerの版を作ってから、この長さのあいだは、毎分の見回りのたびにコマンドを登録し直す。
 * 一覧を丸ごと置き換えるので、何度登録しても同じ。新しいCron Triggerが動き出すまでに
 * 数分から15分ほどかかることがあるので、長めにとる
 */
export const REGISTER_AFTER_DEPLOY_MS = 30 * 60 * 1000;

/**
 * その時刻が、Workerの版を作ってから REGISTER_AFTER_DEPLOY_MS のあいだか。
 * 版を作った時刻は、version_metadata(wrangler.jsonc)の timestamp。読めなければ、登録しない
 */
export function isJustDeployed(version: VersionMetadata, now: Date): boolean {
	const createdAt = Date.parse(version.timestamp);
	return (
		Number.isFinite(createdAt) &&
		now.getTime() - createdAt < REGISTER_AFTER_DEPLOY_MS
	);
}

/** COMMANDS を、サーバーのコマンドとして、一覧で丸ごと置き換える。登録したコマンドの名前を返す */
export async function registerCommands(
	discord: DiscordApi,
	applicationId: string,
	guildId: string,
): Promise<string[]> {
	const registered = await discord.putGuildCommands(
		applicationId,
		guildId,
		COMMANDS,
	);
	return registered.map((command) => command.name);
}
