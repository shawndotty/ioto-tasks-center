/**
 * 列表条目滚动位置计算：与 ioto-dashboard `src/ui/list-keyboard-nav.ts`
 * 的 `computeListScrollTop` 签名与语义保持一致，便于两插件对照维护。
 * 不调用 scrollIntoView：只改列表自身 scrollTop，不连带滚动弹窗与整页。
 */
export function computeListScrollTop(
	containerTop: number,
	containerBottom: number,
	containerScrollTop: number,
	itemTop: number,
	itemBottom: number,
): number {
	if (itemTop < containerTop) {
		return containerScrollTop + (itemTop - containerTop);
	}
	if (itemBottom > containerBottom) {
		return containerScrollTop + (itemBottom - containerBottom);
	}
	return containerScrollTop;
}
