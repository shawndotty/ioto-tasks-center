/**
 * 「基于此条目创建条目模板」的纯逻辑（[[Plan-20261204-063321]] §2.1）。
 *
 * 零 DOM / 零 Obsidian app 运行期依赖（仅 `isEntryTemplateValid` 的 moment
 * 顶层 import，jiti 单测用 obsidian 桩即可），可被 `node --test` 直测。
 * 只算模板种子（名称 / 正文 / 项目范围），不弹窗、不写设置。
 *
 * 复用既有积木：
 * - `parseChecklistItems` / `taskBlockRange` —— 任务行 + 续写区 + 整棵子树；
 * - `duplicateBlockLines` —— 剥 `#ioto/pin` / `#ioto/repeat` + 勾选位重置 `[ ]`；
 * - `splitTaskLine` —— 逐行剥 `depends`（冒号 / `#ioto/depends/N` 两种形态）；
 * - `isEntryTemplateValid` —— 自检，拒绝产出空壳模板。
 */

import type { TaskEntryTemplate } from './task-entry-template';
import { isEntryTemplateValid } from './task-entry-template';
import { parseChecklistItems } from './note-checklist';
import { duplicateBlockLines } from './note-task-duplicate';
import { splitTaskLine } from './note-task-line';
import { taskBlockRange } from './note-task-swap';
import { extractTaskBlocks } from './note-task-transfer';

/** 条目模板种子（新建弹窗的预填字段）。 */
export interface EntryTemplateSeed {
	name: string;
	content: string;
	projects: string[];
}

/**
 * 固定名 `条目模板-YYYYMMDD`，取**本地日期**（不用 moment，避免打包版语言包问题）。
 * 补零方式与 `src/export.ts:60-62` 的 `pad2` 一致。
 */
export function entryTemplateNameForDate(at: Date): string {
	const pad2 = (value: number): string =>
		value < 10 ? `0${value}` : String(value);
	const stamp = `${at.getFullYear()}${pad2(at.getMonth() + 1)}${pad2(at.getDate())}`;
	return `条目模板-${stamp}`;
}

/**
 * 从 `content` 的 `line` 那张卡生成条目模板种子。
 *
 * - `line` 不在条目里 / 不是任务行 / 块里没有有效任务行 → `null`；
 * - 首行恒为 `[ ]`；pin / repeat / depends 已剥，其它控制项逐字保留；
 * - 续写区与子树随块带走；无项目 → `projects: []`（所有项目可用）。
 */
export function buildEntryTemplateSeed(
	content: string,
	line: number,
	currentProject: string,
	name: string,
): EntryTemplateSeed | null {
	const lines = content.split('\n');
	const items = parseChecklistItems(content, { includeEmpty: true });
	const index = items.findIndex((item) => item.line === line);
	if (index < 0) {
		return null;
	}

	const block = taskBlockRange(items, lines, index);
	if (block.end < block.start) {
		return null;
	}
	if (splitTaskLine(lines[block.start] ?? '') === null) {
		return null;
	}

	const copy = duplicateBlockLines(lines.slice(block.start, block.end + 1), {
		includeContinuation: true,
		dropViewControls: true,
	});
	if (copy === null) {
		return null;
	}

	const stripped = copy.copyLines.map(stripDependsControls);
	const seed: TaskEntryTemplate = {
		id: '',
		name,
		content: stripped.join('\n'),
		projects: currentProject ? [currentProject] : [],
	};
	if (!isEntryTemplateValid(seed)) {
		return null;
	}

	return {
		name: seed.name,
		content: seed.content,
		projects: seed.projects,
	};
}

/**
 * 多选层级门禁（[[Plan-20261205-082459]] §2.1）：选中集合必须是若干
 * 「从缩进 0 根到选中项」的完整祖先链并集，含孤立子任务的多选一律拒绝。
 *
 * - 单选（去重后长度 1）→ `true`，零回归（单选孤立子任务仍可建，照旧）；
 * - 用**原始行号**建 Set：子被父块覆盖时仍算「父已包含」，因此合法；
 * - 任一选中项到根的路径缺任一级祖先 → `false`；stale data-line → `false`。
 */
export function canCreateTemplateFromLines(
	content: string,
	lines: readonly number[],
): boolean {
	const targets = [...new Set(lines)];
	if (targets.length === 0) {
		return false;
	}
	if (targets.length === 1) {
		return true;
	}

	const items = parseChecklistItems(content, { includeEmpty: true });
	const selected = new Set<number>(targets);

	for (const line of targets) {
		const index = items.findIndex((item) => item.line === line);
		if (index < 0) {
			return false; // stale data-line
		}
		const item = items[index];
		if (!item) {
			return false;
		}
		let level = item.indentLevel;
		// 逐级向前找更浅一级的祖先，每一级都必须在选中集合里。
		for (let i = index - 1; i >= 0; i -= 1) {
			const ancestor = items[i];
			if (!ancestor || ancestor.indentLevel >= level) {
				continue;
			}
			if (!selected.has(ancestor.line)) {
				return false; // 缺任一级祖先 = 孤立
			}
			level = ancestor.indentLevel;
			if (level === 0) {
				break;
			}
		}
	}
	return true;
}

/**
 * 从 `content` 的 `lines` 那几张卡生成条目模板种子（[[Plan-20261205-082459]] §2.1）。
 *
 * - 单行委托 `buildEntryTemplateSeed`（零回归）；
 * - 多行按行号升序取块，父子同选由 `extractTaskBlocks` 归一（子不重复），
 *   块间不插空行；控制项按单行同款口径剥除；
 * - 任一块算不出副本或整体不合法 → `null`，绝不产出半个模板。
 */
export function buildEntryTemplateSeedForLines(
	content: string,
	lines: readonly number[],
	currentProject: string,
	name: string,
): EntryTemplateSeed | null {
	const targets = [...new Set(lines)];
	if (targets.length === 0) {
		return null;
	}
	if (targets.length === 1) {
		const only = targets[0];
		return only === undefined
			? null
			: buildEntryTemplateSeed(content, only, currentProject, name);
	}

	const sorted = [...targets].sort((a, b) => a - b);
	const blocks = extractTaskBlocks(content, sorted);
	if (blocks.length === 0) {
		return null;
	}

	const copyLines: string[] = [];
	for (const block of blocks) {
		const copy = duplicateBlockLines(block.blockLines, {
			includeContinuation: true,
			dropViewControls: true,
		});
		if (copy === null) {
			return null;
		}
		copyLines.push(...copy.copyLines.map(stripDependsControls));
	}

	const seed: TaskEntryTemplate = {
		id: '',
		name,
		content: copyLines.join('\n'),
		projects: currentProject ? [currentProject] : [],
	};
	if (!isEntryTemplateValid(seed)) {
		return null;
	}
	return {
		name: seed.name,
		content: seed.content,
		projects: seed.projects,
	};
}

/**
 * 剥一行任务里的 `depends`（`depends：[[…]]` / `#ioto/depends/N`）。
 *
 * 🔴 不能走 `composeTaskLine` 改 `body`：`body === sourceText` 时会逐字节还原
 * `source`，剥离无效（同 `setTaskRepeat` 注释）。非任务行（续行）原样返回。
 * 用哨兵收敛接缝空白，与 `splitDisplayText` 同口径（行首 / 行尾一并收掉）。
 */
function stripDependsControls(line: string): string {
	const parts = splitTaskLine(line);
	if (!parts) {
		return line;
	}

	const depends = parts.controls.filter(
		(control) => control.kind === 'depends',
	);
	if (depends.length === 0) {
		return line;
	}

	const SENTINEL = '\uE000';
	let marked = parts.source;
	for (const control of depends) {
		const at = marked.lastIndexOf(control.raw);
		if (at < 0) {
			continue;
		}
		marked =
			marked.slice(0, at) + SENTINEL + marked.slice(at + control.raw.length);
	}

	const core = marked
		.replace(/[ \t]*\uE000(?:[ \t]*\uE000)*[ \t]*/g, ' ')
		.replace(/\uE000/g, '')
		.trim();
	return `${parts.indent}${parts.listMarker}[${parts.checked}]${parts.gap}${core}${parts.trail}`;
}
