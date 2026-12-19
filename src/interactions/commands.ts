import type { RESTPutAPIApplicationGuildCommandsJSONBody } from "discord-api-types/v10";
import {
	ApplicationCommandOptionType,
	ApplicationCommandType,
	ChannelType,
	PermissionFlags,
} from "../discord/constants.ts";
import { MAX_QUESTION_LENGTH } from "../dit/state.ts";
import { MAX_AMOUNT } from "../ledger/entries.ts";
import { COMMAND_TEXTS } from "../texts.ts";

/** コマンドとオプションの名前。Discordで入力する名前なので、変えると登録し直しが要る */
export const OGORI = {
	name: "ogori",
	user: "user",
	amount: "amount",
	memo: "memo",
} as const;

/** 割り勘の相手を選ぶオプションの数(user1〜user9)。払った人を合わせて、10人まで割れる */
export const MAX_WARIKAN_USERS = 9;

export const WARIKAN = {
	name: "warikan",
	amount: "amount",
	/** 相手を選ぶオプションの名前。1つ目(user1)だけが必須 */
	users: Array.from(
		{ length: MAX_WARIKAN_USERS },
		(_, index) => `user${index + 1}`,
	),
	memo: "memo",
} as const;

export const CHANNEL = {
	name: "channel",
	channel: "channel",
} as const;

export const SEISAN = {
	name: "seisan",
	month: "month",
} as const;

export const SETQ = {
	name: "setq",
	question: "question",
	deadline: "deadline",
	resultAt: "result_at",
} as const;

export const SETR = {
	name: "setr",
	result: "result",
	question: "question",
	/** result の選択肢の値。y が Yes、n が No */
	yes: "y",
	no: "n",
} as const;

/** 日時のオプションの長さの上限(「2026-12-20 21:00」は16文字) */
const MAX_DATETIME_LENGTH = 30;

/** メモの長さの上限 */
export const MAX_MEMO_LENGTH = 100;

/**
 * Discordに登録するコマンド。名前は英語、説明は日本語。
 * 1つのサーバーだけで使うので、サーバーのコマンドとして登録する(pnpm register-commands)。
 */
export const COMMANDS: RESTPutAPIApplicationGuildCommandsJSONBody = [
	{
		type: ApplicationCommandType.ChatInput,
		name: OGORI.name,
		description: COMMAND_TEXTS.ogori.description,
		options: [
			{
				type: ApplicationCommandOptionType.User,
				name: OGORI.user,
				description: COMMAND_TEXTS.ogori.user,
				required: true,
			},
			{
				type: ApplicationCommandOptionType.Integer,
				name: OGORI.amount,
				description: COMMAND_TEXTS.ogori.amount,
				required: true,
				min_value: 1,
				max_value: MAX_AMOUNT,
			},
			{
				type: ApplicationCommandOptionType.String,
				name: OGORI.memo,
				description: COMMAND_TEXTS.ogori.memo,
				required: false,
				max_length: MAX_MEMO_LENGTH,
			},
		],
	},
	{
		type: ApplicationCommandType.ChatInput,
		name: WARIKAN.name,
		description: COMMAND_TEXTS.warikan.description,
		// Discordでは、必須のオプションを省略できるものより前に並べる
		options: [
			{
				type: ApplicationCommandOptionType.Integer,
				name: WARIKAN.amount,
				description: COMMAND_TEXTS.warikan.amount,
				required: true,
				min_value: 1,
				max_value: MAX_AMOUNT,
			},
			...WARIKAN.users.map((name, index) => ({
				type: ApplicationCommandOptionType.User,
				name,
				description: COMMAND_TEXTS.warikan.user(index + 1),
				required: index === 0,
			})),
			{
				type: ApplicationCommandOptionType.String,
				name: WARIKAN.memo,
				description: COMMAND_TEXTS.warikan.memo,
				required: false,
				max_length: MAX_MEMO_LENGTH,
			},
		],
	},
	{
		type: ApplicationCommandType.ChatInput,
		name: CHANNEL.name,
		description: COMMAND_TEXTS.channel.description,
		// 使えるのは、サーバー管理の権限を持つ人。サーバー設定の「連携サービス」で、使える人を変えられる
		default_member_permissions: String(PermissionFlags.ManageGuild),
		options: [
			{
				type: ApplicationCommandOptionType.Channel,
				name: CHANNEL.channel,
				description: COMMAND_TEXTS.channel.channel,
				required: true,
				channel_types: [ChannelType.GuildText, ChannelType.GuildAnnouncement],
			},
		],
	},
	{
		type: ApplicationCommandType.ChatInput,
		name: SEISAN.name,
		description: COMMAND_TEXTS.seisan.description,
		options: [
			{
				type: ApplicationCommandOptionType.String,
				name: SEISAN.month,
				description: COMMAND_TEXTS.seisan.month,
				required: false,
				min_length: 7,
				max_length: 7,
			},
		],
	},
	{
		type: ApplicationCommandType.ChatInput,
		name: SETQ.name,
		description: COMMAND_TEXTS.setq.description,
		options: [
			{
				type: ApplicationCommandOptionType.String,
				name: SETQ.question,
				description: COMMAND_TEXTS.setq.question,
				required: true,
				max_length: MAX_QUESTION_LENGTH,
			},
			{
				type: ApplicationCommandOptionType.String,
				name: SETQ.deadline,
				description: COMMAND_TEXTS.setq.deadline,
				required: true,
				max_length: MAX_DATETIME_LENGTH,
			},
			{
				type: ApplicationCommandOptionType.String,
				name: SETQ.resultAt,
				description: COMMAND_TEXTS.setq.resultAt,
				required: true,
				max_length: MAX_DATETIME_LENGTH,
			},
		],
	},
	{
		type: ApplicationCommandType.ChatInput,
		name: SETR.name,
		description: COMMAND_TEXTS.setr.description,
		options: [
			{
				type: ApplicationCommandOptionType.String,
				name: SETR.result,
				description: COMMAND_TEXTS.setr.result,
				required: true,
				choices: [
					{ name: "Yes", value: SETR.yes },
					{ name: "No", value: SETR.no },
				],
			},
			{
				type: ApplicationCommandOptionType.String,
				name: SETR.question,
				description: COMMAND_TEXTS.setr.question,
				required: false,
				// 候補は、自分が出して締め切った議題(src/interactions/setr.ts の handleSetrAutocomplete)
				autocomplete: true,
			},
		],
	},
];
