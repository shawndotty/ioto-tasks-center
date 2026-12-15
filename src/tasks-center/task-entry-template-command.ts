/**
 * 条目模板「命令占位符」的纯函数层（[[Plan-20261215-095023]] 阶段 1）。
 *
 * 零 DOM / 零 Obsidian 运行期依赖：解析并剥离 `{{command:<命令ID>}}` /
 * `{{hotkey:<快捷键>}}`（`\{{` 转义原样保留），以及快捷键归一化与匹配，
 * 可用 `node --test` + jiti 直接单测。
 */

export const ENTRY_TEMPLATE_COMMAND_KEYWORDS = ['command', 'hotkey'] as const;

export type EntryTemplateCommandKind =
	(typeof ENTRY_TEMPLATE_COMMAND_KEYWORDS)[number];

export interface EntryTemplateCommandToken {
	kind: EntryTemplateCommandKind;
	value: string;
	raw: string;
}

export interface ParsedEntryTemplateCommands {
	cleanedContent: string;
	commands: EntryTemplateCommandToken[];
}

export interface HotkeyBindingLike {
	modifiers?: unknown;
	key?: unknown;
}

export interface NormalizedHotkeySpec {
	modifiers: string[];
	key: string;
}

/** 与 `task-entry-template.ts` 的 `VARIABLE_TOKEN_PATTERN` 同口径。 */
const COMMAND_TOKEN_PATTERN = /(\\)?\{\{([^{}]*)\}\}/g;

function isCommandKeyword(keyword: string): keyword is EntryTemplateCommandKind {
	return keyword === 'command' || keyword === 'hotkey';
}

function parseCommandToken(
	inner: string,
	raw: string,
): EntryTemplateCommandToken | null {
	const separatorIndex = inner.indexOf(':');
	const keyword = (
		separatorIndex === -1 ? inner : inner.slice(0, separatorIndex)
	)
		.trim()
		.toLowerCase();
	if (!isCommandKeyword(keyword)) {
		return null;
	}
	const value =
		separatorIndex === -1 ? '' : inner.slice(separatorIndex + 1).trim();
	return { kind: keyword, value, raw };
}

interface SourceLine {
	text: string;
	eol: string;
}

function splitLinesWithEol(content: string): SourceLine[] {
	const lines: SourceLine[] = [];
	let start = 0;
	for (let index = 0; index < content.length; index += 1) {
		if (content[index] !== '\n') {
			continue;
		}
		if (index > start && content[index - 1] === '\r') {
			lines.push({
				text: content.slice(start, index - 1),
				eol: '\r\n',
			});
		} else {
			lines.push({ text: content.slice(start, index), eol: '\n' });
		}
		start = index + 1;
	}
	lines.push({ text: content.slice(start), eol: '' });
	return lines;
}

/**
 * 解析并剥离命令占位符：按正文出现顺序收集命令 token，同时从写入正文中移除。
 * - `\{{...}}` 转义不收集、不剥离，留给 `renderEntryTemplate()` 输出字面量；
 * - 独立成行的占位符整行（连同换行）移除，避免残留空行；
 * - 行内占位符替换为空串并清理行尾空白；
 * - 其它 `{{...}}` 原样保留给变量引擎。
 */
export function parseEntryTemplateCommands(
	content: string,
): ParsedEntryTemplateCommands {
	const commands: EntryTemplateCommandToken[] = [];
	const outputLines: string[] = [];

	for (const line of splitLinesWithEol(content)) {
		const text = line.text;
		COMMAND_TOKEN_PATTERN.lastIndex = 0;
		let cleaned = '';
		let lastIndex = 0;
		let touched = false;
		let match: RegExpExecArray | null;
		while ((match = COMMAND_TOKEN_PATTERN.exec(text)) !== null) {
			if (match[1] === '\\') {
				continue;
			}
			const full = match[0];
			const token = parseCommandToken(match[2] ?? '', full);
			if (!token) {
				continue;
			}
			commands.push(token);
			cleaned += text.slice(lastIndex, match.index);
			lastIndex = match.index + full.length;
			touched = true;
		}
		if (!touched) {
			outputLines.push(text + line.eol);
			continue;
		}
		cleaned += text.slice(lastIndex);
		if (cleaned.trim().length === 0) {
			if (line.eol === '' && outputLines.length > 0) {
				const previous = outputLines[outputLines.length - 1] ?? '';
				outputLines[outputLines.length - 1] = previous.replace(
					/\r?\n$/,
					'',
				);
			}
			continue;
		}
		outputLines.push(cleaned.replace(/[ \t]+$/, '') + line.eol);
	}

	return { cleanedContent: outputLines.join(''), commands };
}

/** 是否为命令占位符的保留变量名（供变量抽取排除）。 */
export function isEntryTemplateCommandVariableName(name: string): boolean {
	return isCommandKeyword(name.trim().toLowerCase());
}

const MODIFIER_ALIASES: Record<string, string> = {
	cmd: 'Meta',
	command: 'Meta',
	meta: 'Meta',
	ctrl: 'Ctrl',
	control: 'Ctrl',
	option: 'Alt',
	alt: 'Alt',
	shift: 'Shift',
};

function normalizeModifier(token: string, isMac: boolean): string | null {
	const lower = token.trim().toLowerCase();
	if (lower.length === 0) {
		return null;
	}
	if (lower === 'mod') {
		return isMac ? 'Meta' : 'Ctrl';
	}
	return MODIFIER_ALIASES[lower] ?? lower;
}

function sortUnique(values: string[]): string[] {
	return [...new Set(values)].sort();
}

/** 归一化快捷键写法（`+` 分隔，最后一段为主键，其余为修饰键）；非法写法返回 null。 */
export function normalizeHotkeySpec(
	spec: string,
	isMac: boolean,
): NormalizedHotkeySpec | null {
	const parts = spec.split('+');
	const rawKey = parts[parts.length - 1]?.trim() ?? '';
	if (rawKey.length === 0) {
		return null;
	}
	const modifiers: string[] = [];
	for (const rawModifier of parts.slice(0, -1)) {
		const modifier = normalizeModifier(rawModifier, isMac);
		if (modifier === null) {
			return null;
		}
		modifiers.push(modifier);
	}
	return { modifiers: sortUnique(modifiers), key: rawKey.toLowerCase() };
}

function normalizeBinding(
	binding: HotkeyBindingLike | null | undefined,
	isMac: boolean,
): NormalizedHotkeySpec | null {
	if (!binding || typeof binding !== 'object') {
		return null;
	}
	const rawKey = typeof binding.key === 'string' ? binding.key : '';
	const key = rawKey.toLowerCase();
	if (key.length === 0) {
		return null;
	}
	const modifiers: string[] = [];
	if (Array.isArray(binding.modifiers)) {
		for (const rawModifier of binding.modifiers) {
			if (typeof rawModifier !== 'string') {
				continue;
			}
			const modifier = normalizeModifier(rawModifier, isMac);
			if (modifier !== null) {
				modifiers.push(modifier);
			}
		}
	}
	return { modifiers: sortUnique(modifiers), key };
}

function hotkeySignature(spec: NormalizedHotkeySpec): string {
	return `${spec.modifiers.join('+')}|${spec.key}`;
}

/**
 * 快捷键写法反查命令 ID：返回去重、保序的命中命令 ID 列表。
 * 0 命中 / 多命中由调用方分别处理。
 */
export function matchHotkeyBindings(
	spec: string,
	table: ReadonlyArray<{
		commandId: string;
		bindings: readonly HotkeyBindingLike[];
	}>,
	isMac: boolean,
): string[] {
	const normalizedSpec = normalizeHotkeySpec(spec, isMac);
	if (!normalizedSpec) {
		return [];
	}
	const target = hotkeySignature(normalizedSpec);
	const matches: string[] = [];
	const seen = new Set<string>();
	for (const entry of table) {
		for (const binding of entry.bindings) {
			const normalized = normalizeBinding(binding, isMac);
			if (!normalized) {
				continue;
			}
			if (hotkeySignature(normalized) !== target) {
				continue;
			}
			if (seen.has(entry.commandId)) {
				continue;
			}
			seen.add(entry.commandId);
			matches.push(entry.commandId);
		}
	}
	return matches;
}
