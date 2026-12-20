/**
 * 笔记浏览窗口列表分页的纯逻辑（[[Plan-20261220-123805]] M1）。
 *
 * 零 DOM、零 obsidian 运行时依赖：只 `import type`，可在 `node --test` + jiti 下单测。
 * 每页条数固定 100（常量，不新增设置项）。
 */

/** 每页条数（已确认决策：100 条，不新增设置项）。 */
export const LINK_BROWSER_PAGE_SIZE = 100;

/** 总页数：空结果按 1 页约定（分页器不显示，但页码永远落在有效区间）。 */
export function pageCountOf(
	total: number,
	pageSize: number = LINK_BROWSER_PAGE_SIZE,
): number {
	const size = normalizePageSize(pageSize);
	const count = Number.isFinite(total) ? Math.max(0, Math.trunc(total)) : 0;
	return Math.max(1, Math.ceil(count / size));
}

/** 页码夹取到 `[1, totalPages]`；非法值（NaN / 小数 / 越界）按边界处理。 */
export function clampPage(
	page: number,
	total: number,
	pageSize: number = LINK_BROWSER_PAGE_SIZE,
): number {
	const totalPages = pageCountOf(total, pageSize);
	if (!Number.isFinite(page)) {
		return 1;
	}
	const normalized = Math.trunc(page);
	if (normalized < 1) {
		return 1;
	}
	return Math.min(normalized, totalPages);
}

/** 全局序号（0 基）所在页码；越界序号夹到有效区间，空结果返回 1。 */
export function pageOfIndex(
	index: number,
	total: number,
	pageSize: number = LINK_BROWSER_PAGE_SIZE,
): number {
	const size = normalizePageSize(pageSize);
	if (total <= 0 || !Number.isFinite(index)) {
		return 1;
	}
	const safeIndex = Math.max(0, Math.min(total - 1, Math.trunc(index)));
	return clampPage(Math.floor(safeIndex / size) + 1, total, size);
}

/** 按 `step` 页步进后的页码（页边界夹住，供分页器按钮 / 跨页翻页使用）。 */
export function nextPageForStep(
	step: number,
	page: number,
	total: number,
	pageSize: number = LINK_BROWSER_PAGE_SIZE,
): number {
	const current = clampPage(page, total, pageSize);
	const delta = Number.isFinite(step) ? Math.trunc(step) : 0;
	return clampPage(current + delta, total, pageSize);
}

export interface PageSlice<T> {
	items: T[];
	/** 夹取后的当前页码（1 基）。 */
	page: number;
	totalPages: number;
	total: number;
	/** 当前页在完整列表中的 0 基起始序号（空结果 0）。 */
	startIndex: number;
	/** 当前页在完整列表中的 0 基结束序号（不含，空结果 0）。 */
	endIndex: number;
}

/** 取当前页切片与全局区间；不修改传入数组。 */
export function pageSlice<T>(
	entries: readonly T[],
	page: number,
	pageSize: number = LINK_BROWSER_PAGE_SIZE,
): PageSlice<T> {
	const size = normalizePageSize(pageSize);
	const total = entries.length;
	const totalPages = pageCountOf(total, size);
	if (total === 0) {
		return {
			items: [],
			page: 1,
			totalPages,
			total,
			startIndex: 0,
			endIndex: 0,
		};
	}
	const resolvedPage = clampPage(page, total, size);
	const startIndex = (resolvedPage - 1) * size;
	const endIndex = Math.min(total, startIndex + size);
	return {
		items: entries.slice(startIndex, endIndex),
		page: resolvedPage,
		totalPages,
		total,
		startIndex,
		endIndex,
	};
}

function normalizePageSize(pageSize: number): number {
	if (!Number.isFinite(pageSize) || pageSize < 1) {
		return LINK_BROWSER_PAGE_SIZE;
	}
	return Math.max(1, Math.trunc(pageSize));
}
