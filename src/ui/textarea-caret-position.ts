/**
 * 条目模板补全浮层的光标定位几何与镜像测量（[[Plan-20261215-145510]]）。
 *
 * 用隐藏镜像 div 复制 textarea 排版样式，测出光标所在行的矩形；
 * 再用纯几何函数在「下方优先 / 翻到上方 / 限高夹取」间选位。
 * 本文件不 import 运行期 `obsidian`，顶层不访问 DOM，纯函数可被 jiti 单测。
 */

export const CARET_POPOVER_GAP = 4;
export const CARET_POPOVER_MARGIN = 4;
export const CARET_POPOVER_MAX_WIDTH = 360;
export const CARET_POPOVER_MIN_WIDTH = 260;
export const CARET_POPOVER_MAX_HEIGHT = 240;
export const CARET_POPOVER_MOBILE_BREAKPOINT = 640;

/** 光标行矩形（相对 wrapper 左上角） */
export interface CaretLineRect {
	top: number;
	bottom: number;
	left: number;
	height: number;
}

/** 可视边界（相对 wrapper 左上角） */
export interface CaretPopoverBounds {
	top: number;
	bottom: number;
	left: number;
	right: number;
}

export interface CaretPopoverPlacementInput {
	anchor: CaretLineRect;
	popupWidth: number;
	popupHeight: number;
	bounds: CaretPopoverBounds;
	gap?: number;
	margin?: number;
	maxWidth?: number;
	maxHeight?: number;
}

export interface CaretPopoverPlacement {
	top: number;
	left: number;
	/** 应用后浮层的最终最大宽度（= min(360, 可视区宽度)） */
	maxWidth: number;
	/** 需要时写入的 max-height（不触发限高时为 null） */
	maxHeight: number | null;
	/** 摆放结果，供真机验收/调试断言 */
	placement: 'below' | 'above' | 'clamped';
}

function clamp(value: number, min: number, max: number): number {
	if (max < min) {
		return min;
	}
	return Math.min(Math.max(value, min), max);
}

export function computeCaretPopoverPlacement(
	input: CaretPopoverPlacementInput,
): CaretPopoverPlacement | null {
	const gap = input.gap ?? CARET_POPOVER_GAP;
	const margin = input.margin ?? CARET_POPOVER_MARGIN;
	const maxWidthInput = input.maxWidth ?? CARET_POPOVER_MAX_WIDTH;
	const maxHeightInput = input.maxHeight ?? CARET_POPOVER_MAX_HEIGHT;
	const { anchor, bounds } = input;
	const boundsWidth = bounds.right - bounds.left;
	const boundsHeight = bounds.bottom - bounds.top;
	if (boundsWidth <= 0 || boundsHeight <= 0) {
		return null;
	}

	const maxWidth = Math.max(0, Math.min(maxWidthInput, boundsWidth));
	const width = Math.min(Math.max(0, input.popupWidth), maxWidth);
	const minLeft = bounds.left + margin;
	const maxLeft = bounds.right - margin - width;
	const left =
		maxLeft < minLeft
			? minLeft
			: clamp(anchor.left, minLeft, maxLeft);

	const spaceBelow = bounds.bottom - margin - (anchor.bottom + gap);
	const spaceAbove = anchor.top - gap - (bounds.top + margin);
	const height = Math.max(0, input.popupHeight);

	let top: number;
	let maxHeight: number | null = null;
	let visibleHeight = height;
	let placement: CaretPopoverPlacement['placement'];

	if (height <= spaceBelow) {
		top = anchor.bottom + gap;
		placement = 'below';
	} else if (height <= spaceAbove) {
		top = anchor.top - gap - height;
		placement = 'above';
	} else {
		const belowIsLarger = spaceBelow >= spaceAbove;
		const sideSpace = belowIsLarger ? spaceBelow : spaceAbove;
		const cap = Math.max(
			0,
			Math.min(maxHeightInput, boundsHeight - 2 * margin),
		);
		maxHeight = clamp(sideSpace, 0, cap);
		visibleHeight = Math.min(height, maxHeight);
		top = belowIsLarger
			? bounds.bottom - margin - visibleHeight
			: bounds.top + margin;
		placement = 'clamped';
	}

	const minTop = bounds.top + margin;
	const maxTop = bounds.bottom - margin - visibleHeight;
	top =
		maxTop < minTop
			? minTop
			: clamp(top, minTop, maxTop);

	return { top, left, maxWidth, maxHeight, placement };
}

export function createCaretMirror(doc: Document): HTMLDivElement {
	const mirrorEl = doc.createElement('div');
	mirrorEl.className = 'ioto-tasks-center__entry-template-caret-mirror';
	mirrorEl.setAttribute('aria-hidden', 'true');
	return mirrorEl;
}

export function measureTextareaCaret(
	wrapperEl: HTMLElement,
	textArea: HTMLTextAreaElement,
	mirrorEl: HTMLDivElement,
): CaretLineRect | null {
	const doc = textArea.ownerDocument;
	const win = doc.defaultView;
	if (!win || !wrapperEl.contains(mirrorEl)) {
		return null;
	}
	let computed: CSSStyleDeclaration;
	try {
		computed = win.getComputedStyle(textArea);
	} catch {
		return null;
	}
	if (!computed) {
		return null;
	}
	const rect = textArea.getBoundingClientRect();
	if (rect.width <= 0 || rect.height <= 0) {
		return null;
	}

	mirrorEl.setCssStyles({
		fontFamily: computed.fontFamily,
		fontSize: computed.fontSize,
		fontWeight: computed.fontWeight,
		fontStyle: computed.fontStyle,
		lineHeight: computed.lineHeight,
		letterSpacing: computed.letterSpacing,
		wordSpacing: computed.wordSpacing,
		textTransform: computed.textTransform,
		textIndent: computed.textIndent,
		textAlign: computed.textAlign,
		direction: computed.direction,
		tabSize: computed.tabSize,
		whiteSpace: computed.whiteSpace,
		overflowWrap: computed.overflowWrap,
		wordBreak: computed.wordBreak,
		paddingTop: computed.paddingTop,
		paddingRight: computed.paddingRight,
		paddingBottom: computed.paddingBottom,
		paddingLeft: computed.paddingLeft,
		borderTopWidth: computed.borderTopWidth,
		borderRightWidth: computed.borderRightWidth,
		borderBottomWidth: computed.borderBottomWidth,
		borderLeftWidth: computed.borderLeftWidth,
		borderStyle: 'solid',
		borderColor: 'transparent',
		boxSizing: 'border-box',
		width: `${textArea.offsetWidth}px`,
		height: '',
		left: `${textArea.offsetLeft}px`,
		top: `${textArea.offsetTop}px`,
	});

	mirrorEl.replaceChildren();
	mirrorEl.append(doc.createTextNode(textArea.value.slice(0, textArea.selectionStart)));
	const markerEl = doc.createElement('span');
	markerEl.textContent = '\u200b';
	markerEl.setCssStyles({ display: 'inline-block', width: '0' });
	mirrorEl.append(markerEl);

	const markerTop = markerEl.offsetTop;
	const markerLeft = markerEl.offsetLeft;
	const markerHeight = markerEl.offsetHeight;
	if (!Number.isFinite(markerTop) || !Number.isFinite(markerLeft)) {
		return null;
	}
	const parsedLineHeight = parseFloat(computed.lineHeight);
	const parsedFontSize = parseFloat(computed.fontSize);
	const lineHeight =
		markerHeight ||
		(Number.isFinite(parsedLineHeight) ? parsedLineHeight : 0) ||
		(Number.isFinite(parsedFontSize) ? parsedFontSize * 1.4 : 0);
	if (!Number.isFinite(lineHeight) || lineHeight <= 0) {
		return null;
	}

	const textAreaTop = textArea.offsetTop;
	let caretTop = textAreaTop + markerTop - textArea.scrollTop;
	let caretBottom = caretTop + lineHeight;
	const caretLeft = textArea.offsetLeft + markerLeft;
	const visibleTop = textAreaTop;
	const visibleBottom = textAreaTop + textArea.clientHeight;
	if (caretBottom <= visibleTop) {
		caretTop = visibleTop;
		caretBottom = visibleTop + lineHeight;
	} else if (caretTop >= visibleBottom) {
		caretTop = visibleBottom - lineHeight;
		caretBottom = visibleBottom;
	}

	if (
		!Number.isFinite(caretTop) ||
		!Number.isFinite(caretBottom) ||
		!Number.isFinite(caretLeft)
	) {
		return null;
	}

	return {
		top: caretTop,
		bottom: caretBottom,
		left: caretLeft,
		height: lineHeight,
	};
}
