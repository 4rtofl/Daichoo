import type { Env } from "../env.ts";
import type { Fetch } from "../http.ts";
import { GitHubAppAuth } from "./app-auth.ts";
import { GitHubContents } from "./contents.ts";

/**
 * 台帳のリポジトリ(wrangler.jsonc の GITHUB_REPOSITORY と GITHUB_BRANCH)を読み書きする。
 * 台帳には、GitHub Appとしてコミットする。トークンは、GitHubを使うときに初めて発行してもらう
 */
export function ledgerRepository(env: Env, fetch: Fetch): GitHubContents {
	const githubApp = new GitHubAppAuth(
		{
			clientId: env.GITHUB_APP_CLIENT_ID,
			privateKey: env.GITHUB_APP_PRIVATE_KEY,
		},
		env.GITHUB_REPOSITORY,
		fetch,
	);
	return new GitHubContents(
		{
			repository: env.GITHUB_REPOSITORY,
			branch: env.GITHUB_BRANCH,
			token: () => githubApp.token(),
		},
		fetch,
	);
}
