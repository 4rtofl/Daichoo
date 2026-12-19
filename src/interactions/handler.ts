import type {
	APIApplicationCommandAutocompleteGuildInteraction,
	APIApplicationCommandAutocompleteInteraction,
	APIApplicationCommandInteraction,
	APIChatInputApplicationCommandGuildInteraction,
	APIInteraction,
	APIInteractionResponse,
	APIMessageComponentGuildInteraction,
	APIMessageComponentInteraction,
	APIModalSubmitGuildInteraction,
	APIModalSubmitInteraction,
} from "discord-api-types/v10";
import { DiscordApi } from "../discord/api.ts";
import {
	ApplicationCommandType,
	ComponentType,
	InteractionResponseType,
	InteractionType,
} from "../discord/constants.ts";
import { verifyDiscordRequest } from "../discord/verify.ts";
import type { Env, WorkerContext } from "../env.ts";
import { ledgerRepository } from "../github/ledger-repository.ts";
import type { Fetch } from "../http.ts";
import { COMMON_TEXTS } from "../texts.ts";
import { handleBetButton, handleBetModal } from "./bet.ts";
import { handleChannel } from "./channel.ts";
import { CHANNEL, OGORI, SEISAN, SETQ, SETR, WARIKAN } from "./commands.ts";
import { type CommandContext, ephemeral } from "./context.ts";
import { handleOgori } from "./ogori.ts";
import { handleSeisan } from "./seisan.ts";
import { handleSetq } from "./setq.ts";
import { handleSetr, handleSetrAutocomplete } from "./setr.ts";
import { handleWarikan } from "./warikan.ts";

/**
 * DiscordからのInteractionを受け付ける。署名を確かめてから、種類ごとに振り分ける。
 * スラッシュコマンドのほか、議題のメッセージのボタン、賭けのモーダルの送信、/setr のオートコンプリートを受ける。
 * https://discord.com/developers/docs/interactions/receiving-and-responding
 */
export async function handleInteractionRequest(
	request: Request,
	env: Env,
	ctx: WorkerContext,
	fetch: Fetch,
): Promise<Response> {
	const body = await verifyDiscordRequest(request, env.DISCORD_PUBLIC_KEY);
	if (body === null) {
		return new Response("invalid request signature", { status: 401 });
	}
	const interaction = JSON.parse(body) as APIInteraction;
	switch (interaction.type) {
		case InteractionType.Ping:
			return Response.json({ type: InteractionResponseType.Pong });
		case InteractionType.ApplicationCommand:
			return Response.json(handleCommand(interaction, env, ctx, fetch));
		case InteractionType.MessageComponent:
			return Response.json(handleComponent(interaction, env));
		case InteractionType.ApplicationCommandAutocomplete:
			return Response.json(await handleAutocomplete(interaction, env, fetch));
		case InteractionType.ModalSubmit:
			return Response.json(handleModalSubmit(interaction, env, ctx, fetch));
		default:
			return new Response("unsupported interaction type", { status: 400 });
	}
}

/**
 * 台帳は1つのサーバーのためのもの。ほかのサーバーやDMからは受け付けない。
 * サーバーのInteractionなら、memberとguild_idがある
 */
function isFromGuild(
	interaction: APIInteraction,
	env: Env,
): interaction is APIInteraction & {
	guild_id: string;
	member: NonNullable<APIInteraction["member"]>;
} {
	if (!env.DISCORD_GUILD_ID) {
		console.error("DISCORD_GUILD_ID is not set (wrangler.jsonc vars)");
	}
	return (
		!!interaction.guild_id &&
		interaction.guild_id === env.DISCORD_GUILD_ID &&
		!!interaction.member
	);
}

function handleCommand(
	interaction: APIApplicationCommandInteraction,
	env: Env,
	ctx: WorkerContext,
	fetch: Fetch,
): APIInteractionResponse {
	if (!isFromGuild(interaction, env)) {
		return ephemeral(COMMON_TEXTS.wrongGuild);
	}
	if (interaction.data.type !== ApplicationCommandType.ChatInput) {
		return ephemeral(COMMON_TEXTS.unknownCommand);
	}

	try {
		const context: CommandContext = {
			// サーバーでのスラッシュコマンドであることは、すぐ上で確かめた
			interaction:
				interaction as APIChatInputApplicationCommandGuildInteraction,
			ctx,
			github: ledgerRepository(env, fetch),
			discord: new DiscordApi(fetch, env.DISCORD_BOT_TOKEN),
		};
		switch (interaction.data.name) {
			case OGORI.name:
				return handleOgori(context);
			case WARIKAN.name:
				return handleWarikan(context);
			case CHANNEL.name:
				return handleChannel(context);
			case SEISAN.name:
				return handleSeisan(context);
			case SETQ.name:
				return handleSetq(context);
			case SETR.name:
				return handleSetr(context);
			default:
				return ephemeral(COMMON_TEXTS.unknownCommand);
		}
	} catch (error) {
		console.error(`/${interaction.data.name} failed:`, error);
		return ephemeral(COMMON_TEXTS.error);
	}
}

/** メッセージのボタン。今あるのは、議題の Yes と No のボタンだけ */
function handleComponent(
	interaction: APIMessageComponentInteraction,
	env: Env,
): APIInteractionResponse {
	if (!isFromGuild(interaction, env)) {
		return ephemeral(COMMON_TEXTS.wrongGuild);
	}
	if (interaction.data.component_type !== ComponentType.Button) {
		return ephemeral(COMMON_TEXTS.unknownCommand);
	}
	return handleBetButton(interaction as APIMessageComponentGuildInteraction);
}

/** オートコンプリート。今あるのは、/setr の question だけ */
async function handleAutocomplete(
	interaction: APIApplicationCommandAutocompleteInteraction,
	env: Env,
	fetch: Fetch,
): Promise<APIInteractionResponse> {
	if (!isFromGuild(interaction, env) || interaction.data.name !== SETR.name) {
		return {
			type: InteractionResponseType.ApplicationCommandAutocompleteResult,
			data: { choices: [] },
		};
	}
	return handleSetrAutocomplete(
		interaction as APIApplicationCommandAutocompleteGuildInteraction,
		ledgerRepository(env, fetch),
	);
}

/** モーダルの送信。今あるのは、賭ける dit を入れるモーダルだけ */
function handleModalSubmit(
	interaction: APIModalSubmitInteraction,
	env: Env,
	ctx: WorkerContext,
	fetch: Fetch,
): APIInteractionResponse {
	if (!isFromGuild(interaction, env)) {
		return ephemeral(COMMON_TEXTS.wrongGuild);
	}
	try {
		return handleBetModal({
			interaction: interaction as APIModalSubmitGuildInteraction,
			ctx,
			github: ledgerRepository(env, fetch),
			discord: new DiscordApi(fetch, env.DISCORD_BOT_TOKEN),
		});
	} catch (error) {
		console.error(`Modal ${interaction.data.custom_id} failed:`, error);
		return ephemeral(COMMON_TEXTS.error);
	}
}
