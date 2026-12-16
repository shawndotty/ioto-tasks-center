/**
 * 模板「所属项目 / 项目范围」多行输入框的按行自动补全纯函数（[[Plan-20261216-080909]] 阶段 1）。
 *
 * 零 DOM / 零 Obsidian 依赖：上下文解析、候选生成、整行替换与按键仲裁，
 * 可由 `node --test` + jiti 直接单测。
 */

export interface ProjectScopeCompletionContext {
	query: string;
	rangeStart: number;
	rangeEnd: number;
}

export interface ProjectScopeCompletionItem {
	label: string;
	/** 插入的项目全名。 */
	insertText: string;
}

export interface ProjectScopeCompletionKeyState {
	open: boolean;
	hasItems: boolean;
}

export type ProjectScopeCompletionKeyAction = 'accept' | 'next' | 'prev' | 'close';

export interface ProjectScopeCompletionEdit {
	text: string;
	cursor: number;
}

/** 项目范围多行文本 → 项目名列表（trim、去空行）；两个弹窗共用同一切分口径。 */
export function splitProjectScopeLines(value: string): string[] {
	return value
		.split('\n')
		.map((line) => line.trim())
		.filter((line) => line.length > 0);
}

export function resolveProjectScopeCompletionContext(
	text: string,
	cursor: number,
): ProjectScopeCompletionContext {
	const clamped = Math.max(0, Math.min(cursor, text.length));
	const lineStart = text.lastIndexOf('\n', clamped - 1) + 1;
	let lineEnd = text.indexOf('\n', clamped);
	if (lineEnd === -1) {
		lineEnd = text.length;
	}
	const query = text.slice(lineStart, clamped).trim();
	return { query, rangeStart: lineStart, rangeEnd: lineEnd };
}

function collectOtherLineNames(text: string, context: ProjectScopeCompletionContext): Set<string> {
	const names = new Set<string>();
	const addLines = (chunk: string): void => {
		for (const line of chunk.split('\n')) {
			const name = line.trim();
			if (name.length > 0) {
				names.add(name);
			}
		}
	};
	addLines(text.slice(0, context.rangeStart));
	addLines(text.slice(context.rangeEnd));
	return names;
}

export function getProjectScopeCompletionItems(
	context: ProjectScopeCompletionContext,
	availableProjects: readonly string[],
	currentText: string,
): ProjectScopeCompletionItem[] {
	const query = context.query.trim();
	const lowerQuery = query.toLowerCase();
	const taken = collectOtherLineNames(currentText, context);

	const prefixMatches: ProjectScopeCompletionItem[] = [];
	const substringMatches: ProjectScopeCompletionItem[] = [];
	for (const project of availableProjects) {
		if (taken.has(project)) {
			continue;
		}
		if (query.length > 0 && project === query) {
			continue;
		}
		if (query.length === 0) {
			prefixMatches.push({ label: project, insertText: project });
			continue;
		}
		const lowerProject = project.toLowerCase();
		if (lowerProject.startsWith(lowerQuery)) {
			prefixMatches.push({ label: project, insertText: project });
		} else if (lowerProject.includes(lowerQuery)) {
			substringMatches.push({ label: project, insertText: project });
		}
	}
	return [...prefixMatches, ...substringMatches];
}

export function applyProjectScopeCompletionEdit(
	text: string,
	context: ProjectScopeCompletionContext,
	item: Pick<ProjectScopeCompletionItem, 'insertText'>,
): ProjectScopeCompletionEdit {
	const before = text.slice(0, context.rangeStart);
	const after = text.slice(context.rangeEnd);
	if (context.rangeEnd < text.length) {
		return {
			text: before + item.insertText + after,
			cursor: context.rangeStart + item.insertText.length + 1,
		};
	}
	return {
		text: `${before}${item.insertText}\n`,
		cursor: context.rangeStart + item.insertText.length + 1,
	};
}

export function resolveProjectScopeCompletionKey(
	key: string,
	state: ProjectScopeCompletionKeyState,
): ProjectScopeCompletionKeyAction | null {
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
