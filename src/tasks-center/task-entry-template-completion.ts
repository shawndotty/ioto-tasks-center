/**
 * 条目模板语法自动补全的纯函数引擎（[[Plan-20261215-142819]] §二.4）。
 *
 * 零 DOM / 零 Obsidian 运行期依赖：只做光标上下文解析、候选生成、整段替换计算
 * 与按键仲裁，可由 `node --test` + jiti 直接单测。
 */

import {
	ENTRY_TEMPLATE_BUILTIN_VARIABLES,
	ENTRY_TEMPLATE_COMMAND_KEYWORDS,
	ENTRY_TEMPLATE_DELIVERABLE_VARIABLE,
	ENTRY_TEMPLATE_KEY_SPECS,
	ENTRY_TEMPLATE_WAIT_PRESETS_MS,
	getEntryTemplateKeyToken,
	getEntryTemplateKeywordSkeleton,
	getEntryTemplateWaitToken,
} from './entry-template-syntax-meta';
import {
	normalizeHotkeySpec,
	type NormalizedHotkeySpec,
} from './task-entry-template-command';

export type EntryTemplateCompletionKind =
	| 'keyword'
	| 'command'
	| 'hotkey'
	| 'key'
	| 'wait';

export interface EntryTemplateCompletionContext {
	kind: EntryTemplateCompletionKind;
	query: string;
	rangeStart: number;
	rangeEnd: number;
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

export interface EntryTemplateCompletionSources {
	commands: ReadonlyArray<EntryTemplateCompletionCommandSource>;
	hotkeys: ReadonlyArray<EntryTemplateCompletionHotkeySource>;
	customVariables?: readonly string[];
	isMac?: boolean;
}

export type EntryTemplateCompletionItemKind =
	| 'keyword'
	| 'variable'
	| 'command'
	| 'hotkey'
	| 'key'
	| 'wait';

export interface EntryTemplateCompletionItem {
	label: string;
	kind: EntryTemplateCompletionItemKind;
	/** 完整替换文本（含 `{{ }}`）。 */
	insertText: string;
	/** locale key，由 UI 层用 `t()` 解析。 */
	detailKey?: string;
	/** 运行时补充说明（命令 ID、命令名等）。 */
	detail?: string;
	/** 插入后光标相对插入末尾回退的字符数（关键字骨架为 2）。 */
	cursorBack?: number;
}

export interface EntryTemplateCompletionEdit {
	text: string;
	cursor: number;
}

export type EntryTemplateCompletionKeyAction =
	| 'accept'
	| 'next'
	| 'prev'
	| 'close';

export interface EntryTemplateCompletionKeyState {
	open: boolean;
	hasItems: boolean;
}

const COMMAND_COMPLETION_LIMIT = 20;

function isValueContextKeyword(
	keyword: string,
): keyword is EntryTemplateCompletionKind {
	return (
		keyword === 'command' ||
		keyword === 'hotkey' ||
		keyword === 'key' ||
		keyword === 'wait'
	);
}

/**
 * 解析光标所在的补全上下文：只分析光标所在行、光标前最近的 `{{`。
 * 转义（奇数个 `\`）、已闭合（`{{` 到光标之间出现 `}}`）、`input` 或未知关键字
 * 均返回 `null`；`rangeStart/rangeEnd` 覆盖整个 `{{...}}`（含同行闭合 `}}`）。
 */
export function resolveEntryTemplateCompletionContext(
	text: string,
	cursor: number,
): EntryTemplateCompletionContext | null {
	const clamped = Math.max(0, Math.min(cursor, text.length));
	const lineStart = text.lastIndexOf('\n', clamped - 1) + 1;
	let lineEnd = text.indexOf('\n', clamped);
	if (lineEnd === -1) {
		lineEnd = text.length;
	}
	const line = text.slice(lineStart, lineEnd);
	const localCursor = clamped - lineStart;
	const before = line.slice(0, localCursor);

	const openIndex = before.lastIndexOf('{{');
	if (openIndex === -1) {
		return null;
	}

	let backslashes = 0;
	for (let index = openIndex - 1; index >= 0; index -= 1) {
		if (line[index] !== '\\') {
			break;
		}
		backslashes += 1;
	}
	if (backslashes % 2 === 1) {
		return null;
	}

	const inner = before.slice(openIndex + 2);
	if (inner.includes('}}')) {
		return null;
	}

	const closeIndex = line.indexOf('}}', localCursor);
	const rangeStart = lineStart + openIndex;
	const rangeEnd =
		closeIndex === -1 ? clamped : lineStart + closeIndex + 2;
	const colonIndex = inner.indexOf(':');
	if (colonIndex === -1) {
		return { kind: 'keyword', query: inner, rangeStart, rangeEnd };
	}

	const keyword = inner.slice(0, colonIndex).trim().toLowerCase();
	if (!isValueContextKeyword(keyword)) {
		return null;
	}
	return {
		kind: keyword,
		query: inner.slice(colonIndex + 1),
		rangeStart,
		rangeEnd,
	};
}

function normalizeQuery(query: string): string {
	return query.trim().toLowerCase();
}

function matchesPrefix(candidate: string, query: string): boolean {
	return query.length === 0 || candidate.toLowerCase().startsWith(query);
}

function matchesSubstring(candidate: string, query: string): boolean {
	return query.length === 0 || candidate.toLowerCase().includes(query);
}

function buildKeywordItems(
	query: string,
	sources: EntryTemplateCompletionSources,
): EntryTemplateCompletionItem[] {
	const items: EntryTemplateCompletionItem[] = [];
	for (const keyword of ENTRY_TEMPLATE_COMMAND_KEYWORDS) {
		if (!matchesPrefix(keyword, query)) {
			continue;
		}
		const insertText = getEntryTemplateKeywordSkeleton(keyword);
		items.push({
			label: insertText,
			kind: 'keyword',
			insertText,
			detailKey: `settings.entryTemplates.syntax.keyword.${keyword}`,
			cursorBack: 2,
		});
	}

	const seen = new Set<string>();
	const variableNames = [
		...ENTRY_TEMPLATE_BUILTIN_VARIABLES,
		ENTRY_TEMPLATE_DELIVERABLE_VARIABLE,
	];
	for (const name of variableNames) {
		seen.add(name);
		if (!matchesPrefix(name, query)) {
			continue;
		}
		items.push({
			label: `{{${name}}}`,
			kind: 'variable',
			insertText: `{{${name}}}`,
			detailKey: `settings.entryTemplates.syntax.variable.${name}`,
		});
	}

	const reserved = new Set<string>([
		...ENTRY_TEMPLATE_COMMAND_KEYWORDS,
		...variableNames,
	]);
	for (const rawName of sources.customVariables ?? []) {
		const name = rawName.trim();
		if (name.length === 0 || reserved.has(name) || seen.has(name)) {
			continue;
		}
		if (!matchesPrefix(name, query)) {
			continue;
		}
		seen.add(name);
		items.push({
			label: `{{${name}}}`,
			kind: 'variable',
			insertText: `{{${name}}}`,
			detailKey: 'settings.entryTemplates.syntax.variable.custom',
		});
	}
	return items;
}

function buildCommandItems(
	query: string,
	sources: EntryTemplateCompletionSources,
): EntryTemplateCompletionItem[] {
	const items: EntryTemplateCompletionItem[] = [];
	for (const command of sources.commands) {
		const name = command.name.trim();
		const id = command.id.trim();
		if (id.length === 0) {
			continue;
		}
		if (
			!matchesSubstring(name, query) &&
			!matchesSubstring(id, query)
		) {
			continue;
		}
		items.push({
			label: name.length > 0 ? name : id,
			kind: 'command',
			insertText: `{{command:${id}}}`,
			detail: id,
		});
		if (items.length >= COMMAND_COMPLETION_LIMIT) {
			break;
		}
	}
	return items;
}

function normalizedSignature(spec: NormalizedHotkeySpec): string {
	return `${spec.modifiers.join('+')}|${spec.key}`;
}

function buildHotkeyItems(
	query: string,
	sources: EntryTemplateCompletionSources,
): EntryTemplateCompletionItem[] {
	const rawQuery = query.trim();
	const lowerQuery = rawQuery.toLowerCase();
	const isMac = sources.isMac === true;
	const normalizedQuery =
		rawQuery.length > 0 ? normalizeHotkeySpec(rawQuery, isMac) : null;
	const querySignature = normalizedQuery
		? normalizedSignature(normalizedQuery)
		: null;
	const items: EntryTemplateCompletionItem[] = [];
	for (const hotkey of sources.hotkeys) {
		const spec = hotkey.spec.trim();
		if (spec.length === 0) {
			continue;
		}
		const matches =
			rawQuery.length === 0 ||
			matchesSubstring(spec, lowerQuery) ||
			matchesSubstring(hotkey.commandName, lowerQuery) ||
			matchesSubstring(hotkey.commandId, lowerQuery);
		let signatureMatches = false;
		if (!matches && querySignature) {
			const normalizedSpec = normalizeHotkeySpec(spec, isMac);
			signatureMatches =
				normalizedSpec !== null &&
				normalizedSignature(normalizedSpec) === querySignature;
		}
		if (!matches && !signatureMatches) {
			continue;
		}
		items.push({
			label: spec,
			kind: 'hotkey',
			insertText: `{{hotkey:${spec}}}`,
			detail: `${hotkey.commandName} (${hotkey.commandId})`,
		});
	}
	return items;
}

function buildKeyItems(query: string): EntryTemplateCompletionItem[] {
	const items: EntryTemplateCompletionItem[] = [];
	for (const spec of ENTRY_TEMPLATE_KEY_SPECS) {
		if (!matchesSubstring(spec, query)) {
			continue;
		}
		items.push({
			label: spec,
			kind: 'key',
			insertText: getEntryTemplateKeyToken(spec),
			detailKey: `settings.entryTemplates.syntax.key.${spec}`,
		});
	}
	return items;
}

function buildWaitItems(query: string): EntryTemplateCompletionItem[] {
	const items: EntryTemplateCompletionItem[] = [];
	for (const ms of ENTRY_TEMPLATE_WAIT_PRESETS_MS) {
		if (!matchesPrefix(String(ms), query)) {
			continue;
		}
		items.push({
			label: String(ms),
			kind: 'wait',
			insertText: getEntryTemplateWaitToken(ms),
			detailKey: 'settings.entryTemplates.syntax.completion.waitMax',
		});
	}
	return items;
}

export function getEntryTemplateCompletionItems(
	context: EntryTemplateCompletionContext,
	sources: EntryTemplateCompletionSources,
): EntryTemplateCompletionItem[] {
	const query = normalizeQuery(context.query);
	switch (context.kind) {
		case 'keyword':
			return buildKeywordItems(query, sources);
		case 'command':
			return buildCommandItems(query, sources);
		case 'hotkey':
			return buildHotkeyItems(context.query, sources);
		case 'key':
			return buildKeyItems(query);
		case 'wait':
			return buildWaitItems(query);
	}
}

export function applyEntryTemplateCompletionEdit(
	text: string,
	context: EntryTemplateCompletionContext,
	item: EntryTemplateCompletionItem,
): EntryTemplateCompletionEdit {
	const nextText =
		text.slice(0, context.rangeStart) +
		item.insertText +
		text.slice(context.rangeEnd);
	const cursor =
		context.rangeStart + item.insertText.length - (item.cursorBack ?? 0);
	return { text: nextText, cursor };
}

export function resolveEntryTemplateCompletionKey(
	key: string,
	state: EntryTemplateCompletionKeyState,
): EntryTemplateCompletionKeyAction | null {
	if (!state.open) {
		return null;
	}
	if (key === 'Escape') {
		return 'close';
	}
	if (!state.hasItems) {
		return null;
	}
	switch (key) {
		case 'ArrowDown':
			return 'next';
		case 'ArrowUp':
			return 'prev';
		case 'Enter':
		case 'Tab':
			return 'accept';
		default:
			return null;
	}
}
