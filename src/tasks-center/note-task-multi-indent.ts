/**
 * 多选批量缩进 / 反缩进的纯计算（[[Plan-20261230-204257]] 步骤 1）。
 *
 * 零 DOM / 零 obsidian，`jiti` 可直导。产出**一段** `BlockEdit`：窗口 =
 * `[min(lines), max(lines)]`，窗口内命中的任务行各自按 `setTaskIndent` ±1 级，
 * 其余行逐字节透传（保住 CRLF 的 `\r` 与行尾空白）。
 *
 * 逐行独立 ±1，不是统一拉平到同一层级：父选子也选时相对层级差保持不变；
 * 只选父不选子时不级联（与现有单行 Tab 语义一致）。
 * `changedLines` 为空表示「零改动」，调用方据此短路（不写盘、不重绘）。
 */

import { setTaskIndent } from './note-task-line';
import type { BlockEdit } from './note-task-transfer';

export interface MultiIndentEdit {
	/** 窗口 = [min(lines), max(lines)]，窗口内未选中的行原样透传 */
	edit: BlockEdit;
	/** 实际发生变化的行号（原坐标，升序），供调用方短路与计数 */
	changedLines: number[];
}

/**
 * 批量缩进 / 反缩进。
 *
 * `null` 条件：`lines` 为空 / 行号越界（`start < 0 || end >= 行数`）。
 * 非任务行 → 原样保留，不计入；已在边界（0 级反缩进 / 8 级再缩进）→ 逐字节
 * 不变，不计入。`changedLines` 为空时仍返回对象，由调用方短路。
 */
export function buildMultiIndentEdit(
	content: string,
	lines: readonly number[],
	delta: number,
): MultiIndentEdit | null {
	const targets = [...new Set(lines)].sort((a, b) => a - b);
	if (targets.length === 0) {
		return null;
	}

	const all = content.split('\n');
	const start = targets[0] ?? 0;
	const end = targets[targets.length - 1] ?? 0;
	if (start < 0 || end >= all.length) {
		return null;
	}

	const wanted = new Set(targets);
	const originalLines = all.slice(start, end + 1);
	const nextLines: string[] = [];
	const changedLines: number[] = [];

	for (let line = start; line <= end; line += 1) {
		const raw = all[line] ?? '';
		if (!wanted.has(line)) {
			nextLines.push(raw); // 集合外：逐字节透传（保住 CRLF 的 `\r` 与行尾空白）
			continue;
		}
		const changed = setTaskIndent(raw, delta);
		if (changed === null) {
			nextLines.push(raw); // 非任务行：原样保留，不计入
			continue;
		}
		if (changed !== raw) {
			changedLines.push(line);
		}
		nextLines.push(changed);
	}

	return {
		edit: { startLine: start, endLine: end, originalLines, nextLines },
		changedLines,
	};
}
