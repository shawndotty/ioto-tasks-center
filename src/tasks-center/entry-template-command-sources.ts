/**
 * 条目模板「命令注册表 + 快捷键表」共享读取（[[Plan-20261215-142819]] §二.5）。
 *
 * 派发层（`src/views/ioto-task/task-entry-template-commands.ts`）与编辑弹窗的
 * 自动补全共用同一份读取、去重与展示串拼装逻辑：派发行为与命中顺序保持不变，
 * 补全侧拿到去重、保序的已注册命令与本机已绑定快捷键快照。
 */

import type { App } from 'obsidian';
import { Platform, TFile } from 'obsidian';

import {
	normalizeHotkeySpec,
	type HotkeyBindingLike,
} from './task-entry-template-command';

/** `app.commands` 的最小可判定形状（与 `task-view-constants.ts` 的 `CommandRegistryLike` 同口径）。 */
export interface EntryTemplateCommandRegistryLike {
	executeCommandById?: (commandId: string) => unknown;
	commands?: Record<string, unknown>;
}

/** `app.hotkeyManager` 不在公开 d.ts 里：本地最小接口 + 运行时守卫。 */
interface HotkeyManagerLike {
	readonly customKeys?: Record<string, HotkeyBindingLike[]>;
}

export interface EntryTemplateHotkeyTableEntry {
	commandId: string;
	bindings: readonly HotkeyBindingLike[];
}

export interface EntryTemplateCompletionCommandSource {
	id: string;
	name: string;
}

export interface EntryTemplateCompletionHotkeySource {
	spec: string;
	commandId: string;
	commandName: string;
}

export interface EntryTemplateCommandSourcesSnapshot {
	commands: EntryTemplateCompletionCommandSource[];
	hotkeys: EntryTemplateCompletionHotkeySource[];
}

export function readEntryTemplateCommandRegistry(
	app: App,
): EntryTemplateCommandRegistryLike | undefined {
	return (app as App & { commands?: EntryTemplateCommandRegistryLike })
		.commands;
}

function readCustomKeys(app: App): Record<string, unknown> | null {
	try {
		const manager = (
			app as App & { hotkeyManager?: HotkeyManagerLike }
		).hotkeyManager;
		const customKeys = manager?.customKeys;
		if (
			customKeys &&
			typeof customKeys === 'object' &&
			!Array.isArray(customKeys)
		) {
			return customKeys;
		}
	} catch (error) {
		console.error(
			'[ioto-tasks-center] failed to read hotkeyManager.customKeys',
			error,
		);
	}
	return null;
}

async function readHotkeysFile(
	app: App,
): Promise<Record<string, unknown> | null> {
	try {
		const configDir = app.vault.configDir;
		if (typeof configDir !== 'string' || configDir.length === 0) {
			return null;
		}
		const path = configDir.endsWith('/')
			? `${configDir}hotkeys.json`
			: `${configDir}/hotkeys.json`;
		const file = app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) {
			return null;
		}
		const parsed: unknown = JSON.parse(await app.vault.cachedRead(file));
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
			return parsed as Record<string, unknown>;
		}
	} catch (error) {
		console.error(
			'[ioto-tasks-center] failed to read hotkeys.json',
			error,
		);
	}
	return null;
}

function filterBindings(raw: unknown[]): HotkeyBindingLike[] {
	const bindings: HotkeyBindingLike[] = [];
	for (const item of raw) {
		if (item && typeof item === 'object') {
			bindings.push(item);
		}
	}
	return bindings;
}

/** 读取当前快捷键表（customKeys 优先，其次 vault 内 `hotkeys.json`）。 */
export async function collectEntryTemplateHotkeyTable(
	app: App,
): Promise<EntryTemplateHotkeyTableEntry[]> {
	const table = new Map<string, readonly HotkeyBindingLike[]>();
	const registry = readEntryTemplateCommandRegistry(app);
	const commands = registry?.commands;
	if (commands && typeof commands === 'object') {
		for (const [commandId, command] of Object.entries(commands)) {
			const hotkeys = (command as { hotkeys?: unknown } | null)?.hotkeys;
			if (Array.isArray(hotkeys) && hotkeys.length > 0) {
				table.set(commandId, filterBindings(hotkeys));
			}
		}
	}

	// customKeys 优先：同一命令 id 存在时覆盖默认键位（与 Obsidian 键位覆盖规则一致）。
	let overrides = readCustomKeys(app);
	if (overrides === null) {
		overrides = await readHotkeysFile(app);
	}
	if (overrides) {
		for (const [commandId, raw] of Object.entries(overrides)) {
			const bindings = Array.isArray(raw) ? filterBindings(raw) : [];
			table.set(commandId, bindings);
		}
	}

	return [...table.entries()].map(([commandId, bindings]) => ({
		commandId,
		bindings,
	}));
}

const MODIFIER_DISPLAY_ORDER = ['Mod', 'Ctrl', 'Alt', 'Shift', 'Meta'];

function sortModifiersForDisplay(modifiers: string[]): string[] {
	return [...new Set(modifiers)].sort((left, right) => {
		const leftIndex = MODIFIER_DISPLAY_ORDER.indexOf(left);
		const rightIndex = MODIFIER_DISPLAY_ORDER.indexOf(right);
		return (
			(leftIndex === -1 ? MODIFIER_DISPLAY_ORDER.length : leftIndex) -
			(rightIndex === -1 ? MODIFIER_DISPLAY_ORDER.length : rightIndex)
		);
	});
}

/**
 * 把绑定对象归一化成展示用快捷键串（如 `Mod+Shift+1`、`Alt+1`）：
 * macOS 上归一化后的 `Meta` 展示为 `Mod`，无效绑定返回 null。
 */
export function formatEntryTemplateHotkeyBinding(
	binding: HotkeyBindingLike | null | undefined,
	isMac: boolean,
): string | null {
	if (!binding || typeof binding !== 'object') {
		return null;
	}
	const rawKey = typeof binding.key === 'string' ? binding.key.trim() : '';
	if (rawKey.length === 0) {
		return null;
	}
	const rawModifiers = Array.isArray(binding.modifiers)
		? binding.modifiers.filter(
				(modifier): modifier is string =>
					typeof modifier === 'string',
			)
		: [];
	const normalized = normalizeHotkeySpec(
		[...rawModifiers, rawKey].join('+'),
		isMac,
	);
	if (!normalized) {
		return null;
	}
	const displayModifiers = normalized.modifiers.map((modifier) =>
		isMac && modifier === 'Meta' ? 'Mod' : modifier,
	);
	return [...sortModifiersForDisplay(displayModifiers), rawKey].join('+');
}

function readCommandName(
	rawCommands: Record<string, unknown> | undefined,
	commandId: string,
): string {
	const raw = rawCommands?.[commandId];
	if (raw && typeof raw === 'object') {
		const name = (raw as { name?: unknown }).name;
		if (typeof name === 'string' && name.trim().length > 0) {
			return name.trim();
		}
	}
	return commandId;
}

/**
 * 读取一次快照：`commands` 与 `hotkeys` 均去重、保序；读取失败时回退为空列表，
 * 不向调用方抛出（与派发层的 try/catch 口径一致）。
 */
export async function collectEntryTemplateCommandSources(
	app: App,
): Promise<EntryTemplateCommandSourcesSnapshot> {
	const registry = readEntryTemplateCommandRegistry(app);
	const rawCommands =
		registry?.commands && typeof registry.commands === 'object'
			? registry.commands
			: undefined;

	const commands: EntryTemplateCompletionCommandSource[] = [];
	if (rawCommands) {
		const seenCommands = new Set<string>();
		for (const [commandId, raw] of Object.entries(rawCommands)) {
			if (seenCommands.has(commandId)) {
				continue;
			}
			seenCommands.add(commandId);
			const name = readCommandName(rawCommands, commandId);
			commands.push({
				id: commandId,
				name: raw && typeof raw === 'object' ? name : commandId,
			});
		}
	}

	const hotkeys: EntryTemplateCompletionHotkeySource[] = [];
	let table: EntryTemplateHotkeyTableEntry[] = [];
	try {
		table = await collectEntryTemplateHotkeyTable(app);
	} catch (error) {
		console.error(
			'[ioto-tasks-center] failed to collect hotkey table',
			error,
		);
	}
	const isMac = Platform.isMacOS === true;
	const seenHotkeys = new Set<string>();
	for (const entry of table) {
		const commandName = readCommandName(rawCommands, entry.commandId);
		for (const binding of entry.bindings) {
			const spec = formatEntryTemplateHotkeyBinding(binding, isMac);
			if (!spec) {
				continue;
			}
			const key = `${spec}|${entry.commandId}`;
			if (seenHotkeys.has(key)) {
				continue;
			}
			seenHotkeys.add(key);
			hotkeys.push({
				spec,
				commandId: entry.commandId,
				commandName,
			});
		}
	}

	return { commands, hotkeys };
}
