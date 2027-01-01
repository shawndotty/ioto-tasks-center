/**
 * 任务块共享落点纯函数（[[Plan-20261217-213823]] §4.2）。
 *
 * Task View 的「添加任务 / 无锚点插入条目模板」与外部入口（非任务笔记基于选区
 * 创建任务 / 条目模板）共用同一套五分支落点口径：
 * 主任务区命中 → 主任务区缺失 fail-open → 末条任务之后 → `任务`/`Tasks` 节段首 →
 * 文末新建段。
 *
 * 零 DOM / 零 obsidian 运行时依赖，`jiti` 可直导。
 */

import type { BlockEdit } from './note-task-transfer';
import { parseChecklistItems } from './note-checklist';
import {
	isTaskContinuationLine,
	parentIndentLevelOfTaskLine,
} from './note-continuation';
import { buildTasksSectionHeading } from './note-task-line';
import { findSectionByTitle, parseSections } from './note-sections';
import type { NoteSection } from './note-sections';
import {
	computeSectionEndInsertion,
	resolvePrimarySection,
} from './primary-section';

export type TaskInsertionKind =
	| 'primary-ok'
	| 'primary-missing'
	| 'last-task'
	| 'tasks-section'
	| 'new-section';

export interface TaskInsertionOptions {
	tasksSectionTitle: string;
}

export interface TaskInsertionPlan {
	kind: TaskInsertionKind;
	edit: BlockEdit;
	/** 新插入块首行的 0 基行号（写盘后坐标，供光标 / 测试定位）。 */
	newStartLine: number;
	/** 主任务区有标记但找不到同名节时的标题（fail-open 兜底继续）。 */
	primaryMissingTitle?: string;
	/** 主任务区落点收敛节尾空行池时，需随之吞掉的空白行数。 */
	dropFollowingLines?: number;
	/** 末条任务之后落点：新增行须插到该任务的续行之后。 */
	insertAfterContinuations?: boolean;
	/** 落点是「文末新建节」（`primary-missing` 兜底改写 `kind` 后仍须保留此标记）。 */
	createsNewSection?: boolean;
}

/** 末条任务之后紧邻的续行行数（续行口径复用 note-continuation）。 */
function countContinuationLinesFrom(lines: string[], line: number): number {
	const parent = parentIndentLevelOfTaskLine(lines[line] ?? '');
	let count = 0;
	for (let index = line + 1; index < lines.length; index += 1) {
		if (!isTaskContinuationLine(lines[index] ?? '', parent)) {
			break;
		}
		count += 1;
	}
	return count;
}

/**
 * 计算把 `newLines` 追加进任务文件内容的落点方案。
 * 分支顺序与 `task-view-task-commands.ts` 原 `appendTaskBlock` 逐字对齐。
 */
export function computeTaskBlockInsertion(
	content: string,
	newLines: readonly string[],
	options: TaskInsertionOptions,
): TaskInsertionPlan {
	const lines = content.split('\n');
	const primary = resolvePrimarySection(content);

	if (primary.status === 'ok') {
		const insertion = computeSectionEndInsertion(
			content,
			primary.section,
			newLines,
		);
		return {
			kind: 'primary-ok',
			edit: {
				startLine: insertion.line,
				endLine: insertion.line,
				originalLines: [insertion.originalLine],
				nextLines: insertion.nextLines,
			},
			newStartLine: insertion.nextEditLine,
			dropFollowingLines: insertion.dropFollowingLines,
		};
	}

	let plan: TaskInsertionPlan;
	const items = parseChecklistItems(content, { includeEmpty: true });
	const last = items.length > 0 ? items[items.length - 1] : undefined;

	if (last) {
		const raw = lines[last.line] ?? '';
		const continuationCount = countContinuationLinesFrom(lines, last.line);
		plan = {
			kind: 'last-task',
			edit: {
				startLine: last.line,
				endLine: last.line,
				originalLines: [raw],
				nextLines: [raw, ...newLines],
			},
			newStartLine: last.line + 1 + continuationCount,
			insertAfterContinuations: true,
		};
	} else {
		const section = findSectionByTitle(content, options.tasksSectionTitle);
		if (section) {
			const heading = lines[section.startLine] ?? '';
			plan = {
				kind: 'tasks-section',
				edit: {
					startLine: section.startLine,
					endLine: section.startLine,
					originalLines: [heading],
					nextLines: [heading, ...newLines],
				},
				newStartLine: section.startLine + 1,
			};
		} else {
			const sectionTitle = buildTasksSectionHeading(
				options.tasksSectionTitle,
			);
			if (content.length === 0) {
				plan = {
					kind: 'new-section',
					createsNewSection: true,
					edit: {
						startLine: 0,
						endLine: 0,
						originalLines: [''],
						nextLines: [sectionTitle, ...newLines],
					},
					newStartLine: 1,
				};
			} else {
				const lastIndex = lines.length - 1;
				const lastLine = lines[lastIndex] ?? '';
				if (lastLine.trim() === '') {
					// 末行已是空行：直接复用为分隔，避免双空行。
					plan = {
						kind: 'new-section',
						createsNewSection: true,
						edit: {
							startLine: lastIndex,
							endLine: lastIndex,
							originalLines: [lastLine],
							nextLines: ['', sectionTitle, ...newLines],
						},
						newStartLine: lastIndex + 2,
					};
				} else {
					plan = {
						kind: 'new-section',
						createsNewSection: true,
						edit: {
							startLine: lastIndex,
							endLine: lastIndex,
							originalLines: [lastLine],
							nextLines: [
								lastLine,
								'',
								sectionTitle,
								...newLines,
							],
						},
						newStartLine: lastIndex + 3,
					};
				}
			}
		}
	}

	if (primary.status === 'missing') {
		plan.kind = 'primary-missing';
		plan.primaryMissingTitle = primary.title;
	}

	return plan;
}

/**
 * 新任务落点是否在给定 Section 内（闭区间 [startLine, endLine]），用于
 * 「只看本节」聚焦态决定添加任务后是否保持放大（[[Plan-20270101-220500]] S1）。
 *
 * 口径：`createsNewSection` 一律判假（文末新建节不在任何既有节内；
 * `primary-missing` 兜底改写 `kind` 后仍靠该标记识别）；否则取
 * `plan.edit.startLine` 落在节闭区间内。不额外限制 `newStartLine <= endLine + 1`：
 * 主任务区以段落结尾时插入前置空行会使 `newStartLine` 达 `endLine + 2`，但仍在该节内。
 */
export function isTaskInsertionInsideSection(
	section: Pick<NoteSection, 'startLine' | 'endLine'>,
	plan: Pick<TaskInsertionPlan, 'edit' | 'createsNewSection'>,
): boolean {
	if (plan.createsNewSection === true) {
		return false;
	}
	const line = plan.edit.startLine;
	return line >= section.startLine && line <= section.endLine;
}

/**
 * 外部写盘后是否应为某个打开的任务视图保留「只看本节」聚焦态
 * （[[Research-20270101-222155]] §3.1）。
 *
 * 口径与视图侧 `resolveSectionZoomTarget` 一致：`zoomLine` 必须是 `level > 0`
 * 的节标题行；未聚焦 / 聚焦锚点失效一律判假（退回现状清零）。
 */
export function shouldPreserveSectionZoomOnExternalWrite(
	content: string,
	zoomLine: number | null,
	plan: Pick<TaskInsertionPlan, 'edit' | 'createsNewSection'>,
): boolean {
	if (zoomLine === null) {
		return false;
	}
	const section = parseSections(content).find(
		(item) => item.startLine === zoomLine && item.level > 0,
	);
	if (!section) {
		return false;
	}
	return isTaskInsertionInsideSection(section, plan);
}

/**
 * 把落点方案应用到最新文件内容（外部写入侧用；与 `commitTaskLineAction`
 * 对同一方案的提交口径保持一致，含续行跳过与节尾空白行池收敛）。
 */
export function applyTaskInsertion(
	content: string,
	plan: TaskInsertionPlan,
): string {
	const lines = content.split('\n');
	const startLine = plan.edit.startLine;
	const nextLines = plan.edit.nextLines;
	if (startLine < 0 || startLine >= lines.length) {
		return content;
	}

	if (plan.insertAfterContinuations && nextLines.length > 1) {
		const parent = parentIndentLevelOfTaskLine(lines[startLine] ?? '');
		let contEnd = startLine + 1;
		while (
			contEnd < lines.length &&
			isTaskContinuationLine(lines[contEnd] ?? '', parent)
		) {
			contEnd += 1;
		}
		lines.splice(startLine, 1, nextLines[0] ?? '');
		lines.splice(contEnd, 0, ...nextLines.slice(1));
		return lines.join('\n');
	}

	const removeCount = Math.max(
		1,
		plan.edit.endLine - plan.edit.startLine + 1,
	);
	lines.splice(startLine, removeCount, ...nextLines);

	const drop = plan.dropFollowingLines ?? 0;
	if (drop > 0) {
		const tail = startLine + nextLines.length;
		let remove = 0;
		while (remove < drop && (lines[tail + remove] ?? '').trim() === '') {
			remove += 1;
		}
		if (remove > 0) {
			lines.splice(tail, remove);
		}
	}

	return lines.join('\n');
}
