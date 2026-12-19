/** Workerの環境変数とシークレット(wrangler.jsonc の vars と secrets) */
export interface Env {
	/** Developer Portalの Public Key。Interactionの署名を確かめる */
	DISCORD_PUBLIC_KEY: string;
	/** Botのトークン。/channel で、送り先のチャンネルにお知らせを送る */
	DISCORD_BOT_TOKEN: string;
	/** Developer Portalの Application ID。デプロイした直後の毎分の見回りで、コマンドを登録するのに使う */
	DISCORD_APPLICATION_ID: string;
	/** Botを使うDiscordサーバーのID。ほかのサーバーからのコマンドは受け付けない */
	DISCORD_GUILD_ID: string;
	/** 台帳を置くリポジトリ(「所有者/リポジトリ名」) */
	GITHUB_REPOSITORY: string;
	/** 台帳を書き込むブランチ */
	GITHUB_BRANCH: string;
	/** 台帳に書き込むGitHub AppのClient ID。Botは、このAppとしてコミットする */
	GITHUB_APP_CLIENT_ID: string;
	/** GitHub Appの秘密鍵(PEM) */
	GITHUB_APP_PRIVATE_KEY: string;
	/** Workerの版の情報(wrangler.jsonc の version_metadata)。デプロイした直後かを、版を作った時刻で決める */
	CF_VERSION_METADATA: VersionMetadata;
}

/** version_metadata のバインディングで渡される、Workerの版の情報 */
export interface VersionMetadata {
	/** 版のID */
	id: string;
	/** 版のタグ。付けていなければ空 */
	tag: string;
	/** 版を作った時刻(ISO 8601) */
	timestamp: string;
}

/** Workerの実行コンテキストのうち、使うものだけ。返事を返した後も、終わるまで処理を続けさせる */
export interface WorkerContext {
	waitUntil(promise: Promise<unknown>): void;
}

/** Cron Triggerで呼ばれたときに渡されるもののうち、使うものだけ */
export interface ScheduledController {
	/** 予定されていた実行の時刻(ミリ秒)。実際に動いた時刻より少し前のことがある */
	scheduledTime: number;
	/** 実行のきっかけになった、wrangler.jsonc の triggers.crons の式 */
	cron: string;
}
