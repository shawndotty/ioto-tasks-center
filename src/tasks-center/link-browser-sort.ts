/**
 * 笔记浏览窗口（项目笔记 / 任务相关链接共用弹窗）的排序纯逻辑
 * （[[Plan-20261220-112436]] §三 M1）。
 *
 * 零 DOM、零 obsidian 运行时依赖：只 `import type`，可在 `node --test` + jiti 下单测。
 * 排序只决定列表渲染顺序，不修改传入数组/快照。
 */

import type { TaskLinkEntry } from './types';

/** 确认口径（[[Research-20261220-111642]] §八）：严格只有 6 项，无「默认顺序」。 */
export type LinkBrowserSortMode =
	| 'updated-desc'
	| 'updated-asc'
	| 'created-desc'
	| 'created-asc'
	| 'name-asc'
	| 'name-desc';

/** 与需求原文 6 项一一对应；浮层行顺序、键盘 Tab 顺序都以此为准。 */
export const LINK_BROWSER_SORT_MODE_ORDER: readonly LinkBrowserSortMode[] = [
	'updated-desc',
	'updated-asc',
	'created-desc',
	'created-asc',
	'name-asc',
	'name-desc',
];

/** 确认口径：仅 6 项，默认「修改时间（从新到旧）」。 */
export const DEFAULT_LINK_BROWSER_SORT_MODE: LinkBrowserSortMode =
	'updated-desc';

const NAME_COLLATOR = new Intl.Collator('zh-Hans-CN', {
	numeric: true,
	sensitivity: 'base',
});

/** 排序键 = 列表第一行实际显示的名字（与 resolveNoteNameLines 的主行口径一致）。 */
function sortName(entry: TaskLinkEntry): string {
	if (entry.kind === 'external') {
		return entry.title;
	}
	const alias = entry.alias?.trim();
	return alias ? alias : entry.title;
}

function compareName(left: TaskLinkEntry, right: TaskLinkEntry): number {
	return (
		NAME_COLLATOR.compare(sortName(left), sortName(right)) ||
		left.path.localeCompare(right.path)
	);
}

function compareTime(
	left: TaskLinkEntry,
	right: TaskLinkEntry,
	field: 'mtime' | 'ctime',
	direction: 'asc' | 'desc',
): number {
	const a = left[field];
	const b = right[field];
	if (a === undefined && b === undefined) return 0;
	if (a === undefined) return 1;
	if (b === undefined) return -1;
	const diff = direction === 'desc' ? b - a : a - b;
	return diff || compareName(left, right);
}

/** 始终返回新数组，不修改传入数组；稳定排序，缺失时间组内保持原顺序。 */
export function sortLinkEntries(
	entries: readonly TaskLinkEntry[],
	sortMode: LinkBrowserSortMode,
): TaskLinkEntry[] {
	const indexed = entries.map((entry, index) => ({ entry, index }));
	const compare = (
		left: { entry: TaskLinkEntry; index: number },
		right: { entry: TaskLinkEntry; index: number },
	): number => {
		let result = 0;
		switch (sortMode) {
			case 'updated-desc':
			case 'updated-asc':
				result = compareTime(
					left.entry,
					right.entry,
					'mtime',
					sortMode === 'updated-desc' ? 'desc' : 'asc',
				);
				break;
			case 'created-desc':
			case 'created-asc':
				result = compareTime(
					left.entry,
					right.entry,
					'ctime',
					sortMode === 'created-desc' ? 'desc' : 'asc',
				);
				break;
			case 'name-asc':
				result = compareName(left.entry, right.entry);
				break;
			case 'name-desc': {
				const nameDiff = NAME_COLLATOR.compare(
					sortName(left.entry),
					sortName(right.entry),
				);
				result =
					-nameDiff || left.entry.path.localeCompare(right.entry.path);
				break;
			}
		}
		return result || left.index - right.index;
	};
	return indexed.sort(compare).map((item) => item.entry);
}
