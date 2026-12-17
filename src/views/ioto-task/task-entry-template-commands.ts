/**
 * 条目模板动作占位符的派发层：命令 / 快捷键 / 输入 / 按键 / 等待
 * （[[Plan-20261215-095023]] 阶段 3，[[Plan-20261215-140833]] 阶段 5）。
 *
 * 模板写入完成后按正文顺序执行动作链：
 * - `{{command:<命令ID>}}` / `{{hotkey:<快捷键>}}` 触发即返回（失败只 `Notice` 并继续）；
 * - `{{input:<文本>}}` / `{{key:<按键>}}` / `{{wait:<毫秒>}}` 串行 `await`，每步重新解析
 *   输入目标；任一动作失败只 `Notice` 并**立即停止后续动作**（模板已写入，不回滚）。
 * 所有异常在派发层内部消化，绝不向调用方抛出。
 */

import { Notice, Platform, type App } from 'obsidian';

import { t } from '../../lang/helpter';
import {
	collectEntryTemplateHotkeyTable,
	readEntryTemplateCommandRegistry,
	type EntryTemplateHotkeyTableEntry,
} from '../../tasks-center/entry-template-command-sources';
import {
	ENTRY_TEMPLATE_ACTION_WAIT_BUDGET_MS,
	matchHotkeyBindings,
	parseEntryTemplateKeySpec,
	parseEntryTemplateWaitMs,
	type EntryTemplateCommandToken,
} from '../../tasks-center/task-entry-template-command';
import type { TaskViewHost } from './task-view-host';
import { canDispatch as canDispatchOnHost } from './task-view-command-readiness';
import { saveInlineEdits } from './task-view-external-writeback';
import {
	COMMAND_READINESS_POLL_MS,
	type CommandRegistryLike,
} from './task-view-constants';
import {
	insertTextIntoActionTarget,
	pressKeyOnActionTarget,
	resolveEntryTemplateActionTarget,
	resolveEntryTemplateActionTargetFromApp,
	type EntryTemplateActionTarget,
} from './task-entry-template-input';

/** 命令就绪短轮询：比卡片动作的 5s 补偿短，避免模板应用后等待过久。 */
export const ENTRY_COMMAND_READINESS_POLL_MS = COMMAND_READINESS_POLL_MS;
export const ENTRY_COMMAND_READINESS_TIMEOUT_MS = 2000;

export type HotkeyCommandResolution =
	| { status: 'found'; commandId: string }
	| { status: 'none' }
	| { status: 'ambiguous'; commandIds: string[] };

/** 派发核心依赖的宿主：视图内与外部入口（仅 App）共用同一套派发逻辑。 */
export interface EntryTemplateDispatchHost {
	app: App;
	canDispatch: (commandId: string) => boolean;
	/** 视图内才有的派发前落盘；外部入口不提供即跳过。 */
	saveInlineEdits?: () => Promise<void>;
	resolveActionTarget: () => EntryTemplateActionTarget;
	/** 写入动作目标时的视图上下文（视图内传 view；外部入口不传）。 */
	writebackContext?: TaskViewHost;
}

function readCommandRegistry(
	host: { app: App },
): CommandRegistryLike | undefined {
	return readEntryTemplateCommandRegistry(host.app);
}

/** 按当前键位表反查快捷键对应的命令 ID：0 命中 / 多命中均不猜测。 */
export async function resolveHotkeyCommandId(
	host: { app: App },
	spec: string,
): Promise<HotkeyCommandResolution> {
	let table: EntryTemplateHotkeyTableEntry[] = [];
	try {
		table = await collectEntryTemplateHotkeyTable(host.app);
	} catch (error) {
		console.error('[ioto-tasks-center] failed to collect hotkey table', error);
	}
	const matches = matchHotkeyBindings(
		spec,
		table,
		Platform.isMacOS === true,
	);
	const [first] = matches;
	if (!first) {
		return { status: 'none' };
	}
	if (matches.length === 1) {
		return { status: 'found', commandId: first };
	}
	return { status: 'ambiguous', commandIds: matches };
}

function delay(ms: number): Promise<void> {
	return new Promise((resolve) => {
		window.setTimeout(resolve, ms);
	});
}

/** 等待命令注册就绪（短轮询）；超时返回 false，不静默由调用方 `Notice`。 */
export async function awaitEntryCommandReady(
	host: { app: App },
	commandId: string,
): Promise<boolean> {
	if (canDispatchOnHost(host, commandId)) {
		return true;
	}
	const deadline = Date.now() + ENTRY_COMMAND_READINESS_TIMEOUT_MS;
	while (Date.now() < deadline) {
		await delay(ENTRY_COMMAND_READINESS_POLL_MS);
		if (canDispatchOnHost(host, commandId)) {
			return true;
		}
	}
	return canDispatchOnHost(host, commandId);
}

async function dispatchEntryCommandToken(
	host: EntryTemplateDispatchHost,
	templateName: string,
	token: EntryTemplateCommandToken,
): Promise<void> {
	const value = token.value.trim();
	if (value.length === 0) {
		new Notice(
			t('notice.entryTemplate.commandEmpty', [templateName, token.raw]),
		);
		return;
	}

	let commandId = value;
	if (token.kind === 'hotkey') {
		const resolved = await resolveHotkeyCommandId(host, value);
		if (resolved.status === 'none') {
			new Notice(
				t('notice.entryTemplate.hotkeyNotFound', [
					templateName,
					token.raw,
				]),
			);
			return;
		}
		if (resolved.status === 'ambiguous') {
			new Notice(
				t('notice.entryTemplate.hotkeyAmbiguous', [
					templateName,
					token.raw,
				]),
			);
			return;
		}
		commandId = resolved.commandId;
	}

	const ready = await awaitEntryCommandReady(host, commandId);
	if (!ready) {
		new Notice(
			t('notice.entryTemplate.commandNotReady', [
				templateName,
				token.raw,
			]),
		);
		return;
	}

	const registry = readCommandRegistry(host);
	if (!registry || typeof registry.executeCommandById !== 'function') {
		new Notice(
			t('notice.entryTemplate.commandNotReady', [
				templateName,
				token.raw,
			]),
		);
		return;
	}

	try {
		// 派发前最后一步落盘（非破坏、保持编辑态），等待期的输入一并写盘。
		if (host.saveInlineEdits) {
			try {
				await host.saveInlineEdits();
			} catch (error) {
				console.error(
					'[ioto-tasks-center] saveInlineEdits failed before entry template command',
					error,
				);
			}
		}
		const result = registry.executeCommandById(commandId);
		// 核心会丢弃异步回调的 Promise：仅依次触发，不等待命令完成。
		void Promise.resolve(result);
		if (result === false) {
			new Notice(
				t('notice.entryTemplate.commandFailed', [
					templateName,
					token.raw,
				]),
			);
		}
	} catch (error) {
		console.error(
			`[ioto-tasks-center] entry template command failed: ${commandId}`,
			error,
		);
		new Notice(
			t('notice.entryTemplate.commandFailed', [
				templateName,
				token.raw,
			]),
		);
	}
}

interface ActionChainState {
	waitedMs: number;
}

/** 执行单个动作占位符；返回 `true` 继续下一 token，`false` 立即停止。 */
async function dispatchEntryActionToken(
	host: EntryTemplateDispatchHost,
	templateName: string,
	token: EntryTemplateCommandToken,
	state: ActionChainState,
): Promise<boolean> {
	const value = token.value.trim();
	switch (token.kind) {
		case 'input': {
			if (value.length === 0) {
				new Notice(
					t('notice.entryTemplate.actionInvalid', [
						templateName,
						token.raw,
					]),
				);
				return false;
			}
			const target = host.resolveActionTarget();
			if (target.kind === 'none') {
				new Notice(
					t('notice.entryTemplate.actionTargetMissing', [
						templateName,
						token.raw,
					]),
				);
				return false;
			}
			if (
				!insertTextIntoActionTarget(
					target,
					value,
					host.writebackContext,
				)
			) {
				new Notice(
					t('notice.entryTemplate.actionFailed', [
						templateName,
						token.raw,
					]),
				);
				return false;
			}
			return true;
		}
		case 'key': {
			const spec = parseEntryTemplateKeySpec(value);
			if (!spec) {
				new Notice(
					t('notice.entryTemplate.actionInvalid', [
						templateName,
						token.raw,
					]),
				);
				return false;
			}
			const target = host.resolveActionTarget();
			if (target.kind === 'none') {
				new Notice(
					t('notice.entryTemplate.actionTargetMissing', [
						templateName,
						token.raw,
					]),
				);
				return false;
			}
			const accepted = await pressKeyOnActionTarget(
				host.writebackContext,
				target,
				spec,
			);
			if (!accepted) {
				new Notice(
					t('notice.entryTemplate.actionFailed', [
						templateName,
						token.raw,
					]),
				);
				return false;
			}
			return true;
		}
		case 'wait': {
			const ms = parseEntryTemplateWaitMs(value);
			if (ms === null) {
				new Notice(
					t('notice.entryTemplate.actionInvalid', [
						templateName,
						token.raw,
					]),
				);
				return false;
			}
			if (
				state.waitedMs + ms >
				ENTRY_TEMPLATE_ACTION_WAIT_BUDGET_MS
			) {
				new Notice(
					t('notice.entryTemplate.actionBudgetExceeded', [
						templateName,
						token.raw,
					]),
				);
				return false;
			}
			await delay(ms);
			state.waitedMs += ms;
			return true;
		}
		default:
			return true;
	}
}

/**
 * 模板写盘完成后按顺序派发动作占位符；任何异常都在内部消化，
 * 不向调用方抛出（模板已写入成功）。
 * 写盘完成 → 派发前非破坏落盘（`saveInlineEdits`，依赖 `autosaveEdit` 保持编辑态）→ 派发。
 * 动作类失败立即停止剩余动作；命令类失败仍 `Notice` 并继续后续 token。
 */
export async function dispatchEntryTemplateCommandsWithHost(
	host: EntryTemplateDispatchHost,
	templateName: string,
	tokens: readonly EntryTemplateCommandToken[],
): Promise<void> {
	if (tokens.length === 0) {
		return;
	}
	const state: ActionChainState = { waitedMs: 0 };
	for (const token of tokens) {
		if (
			token.kind === 'input' ||
			token.kind === 'key' ||
			token.kind === 'wait'
		) {
			try {
				const shouldContinue = await dispatchEntryActionToken(
					host,
					templateName,
					token,
					state,
				);
				if (!shouldContinue) {
					return;
				}
			} catch (error) {
				console.error(
					'[ioto-tasks-center] entry template action dispatch failed',
					error,
				);
				new Notice(
					t('notice.entryTemplate.actionFailed', [
						templateName,
						token.raw,
					]),
				);
				return;
			}
			continue;
		}
		try {
			await dispatchEntryCommandToken(host, templateName, token);
		} catch (error) {
			console.error(
				'[ioto-tasks-center] entry template command dispatch failed',
				error,
			);
			new Notice(
				t('notice.entryTemplate.commandFailed', [
					templateName,
					token.raw,
				]),
			);
		}
	}
}

export function dispatchEntryTemplateCommands(
	view: TaskViewHost,
	templateName: string,
	tokens: readonly EntryTemplateCommandToken[],
): Promise<void> {
	return dispatchEntryTemplateCommandsWithHost(
		{
			app: view.app,
			canDispatch: (commandId) => canDispatchOnHost(view, commandId),
			saveInlineEdits: () => saveInlineEdits(view),
			resolveActionTarget: () => resolveEntryTemplateActionTarget(view),
			writebackContext: view,
		},
		templateName,
		tokens,
	);
}

export function dispatchEntryTemplateCommandsFromApp(
	app: App,
	templateName: string,
	tokens: readonly EntryTemplateCommandToken[],
): Promise<void> {
	return dispatchEntryTemplateCommandsWithHost(
		{
			app,
			canDispatch: (commandId) => canDispatchOnHost({ app }, commandId),
			resolveActionTarget: () =>
				resolveEntryTemplateActionTargetFromApp(app),
		},
		templateName,
		tokens,
	);
}
