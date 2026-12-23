/**
 * Shift + 进编辑手势的点击落点换算（[[Plan-20261221-214409]] §三.1）。
 *
 * 纯函数为主、**不 import 运行期 `obsidian`**，可被 jiti 直接单测；类型只用
 * `import type`（不形成值级依赖环）。DOM 适配函数全部包 try/catch，失败返回
 * `null` / `false`，由调用方静默回退现有落点。
 */
import type { EmbeddedEditorHandle } from './embedded-editor';
import type { EditCaretPoint } from './render-note-types';

/** 内容盒几何（`getBoundingClientRect` + `clientLeft/Top` + 计算样式 padding）。 */
export interface CaretBoxMetrics {
	left: number;
	top: number;
	clientLeft: number;
	clientTop: number;
	paddingLeft: number;
	paddingTop: number;
}

export interface RelativePoint {
	dx: number;
	dy: number;
}

/** 纯几何：把视口坐标换算成相对元素「内容盒」左上角的偏移。 */
export function pointRelativeToBox(
	box: CaretBoxMetrics,
	clientX: number,
	clientY: number,
): RelativePoint | null {
	const dx = clientX - (box.left + box.clientLeft + box.paddingLeft);
	const dy = clientY - (box.top + box.clientTop + box.paddingTop);
	if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
		return null;
	}
	return { dx, dy };
}

function measureContentBox(el: Element): CaretBoxMetrics | null {
	try {
		if (typeof el.getBoundingClientRect !== 'function') {
			return null;
		}
		const rect = el.getBoundingClientRect();
		if (!rect) {
			return null;
		}
		const view = el.ownerDocument?.defaultView ?? null;
		let paddingLeft = 0;
		let paddingTop = 0;
		if (view && typeof view.getComputedStyle === 'function') {
			const style = view.getComputedStyle(el);
			paddingLeft = Number.parseFloat(style.paddingLeft) || 0;
			paddingTop = Number.parseFloat(style.paddingTop) || 0;
		}
		const htmlEl = el as HTMLElement;
		const clientLeft =
			typeof htmlEl.clientLeft === 'number' ? htmlEl.clientLeft : 0;
		const clientTop =
			typeof htmlEl.clientTop === 'number' ? htmlEl.clientTop : 0;
		return {
			left: rect.left,
			top: rect.top,
			clientLeft,
			clientTop,
			paddingLeft,
			paddingTop,
		};
	} catch {
		return null;
	}
}

/** 点击落点可对齐到的预览块候选（对齐用，见 [[Research-20261222-131418]] §3.1）。 */
export const CARET_BLOCK_SELECTOR =
	'li, p, h1, h2, h3, h4, h5, h6, blockquote, pre, table, hr';

/** 任务视图外滚容器选择器：blockTop 基准优先取它的内容顶。 */
const CARET_SCROLL_SELECTOR = '.ioto-task-view__scroll';

function findCaretScrollContainer(el: Element | null | undefined): Element | null {
	if (!el) {
		return null;
	}
	try {
		const candidate = el as Partial<Element>;
		if (typeof candidate.closest !== 'function') {
			return null;
		}
		return candidate.closest(CARET_SCROLL_SELECTOR);
	} catch {
		return null;
	}
}

/**
 * 从事件目标向上找命中的最近预览块：
 * - target 必须能调用 closest；找不到返回 null；
 * - 结果必须严格位于 contentEl 内部（block !== contentEl 且 contentEl.contains(block)），
 *   避免把内容盒外的祖先块当成落点块。
 */
export function nearestCaretBlock(
	target: EventTarget | null | undefined,
	contentEl: Element | null | undefined,
): Element | null {
	if (!target || !contentEl) {
		return null;
	}
	try {
		const candidate = target as Partial<Element>;
		if (typeof candidate.closest !== 'function') {
			return null;
		}
		const block = candidate.closest(CARET_BLOCK_SELECTOR);
		if (!block || block === contentEl) {
			return null;
		}
		if (typeof contentEl.contains !== 'function' || !contentEl.contains(block)) {
			return null;
		}
		return block;
	} catch {
		return null;
	}
}

/** 纯几何：块顶边相对内容盒内容顶的 y 偏移；非有限返回 null。 */
export function blockTopFromRect(
	blockRect: { top: number } | null | undefined,
	box: CaretBoxMetrics | null | undefined,
): number | null {
	if (!blockRect || !box) {
		return null;
	}
	const contentTop = box.top + box.clientTop + box.paddingTop;
	const blockTop = blockRect.top - contentTop;
	if (!Number.isFinite(blockTop)) {
		return null;
	}
	return blockTop;
}

/** 主机内容盒内容顶 + blockTop = 目标屏幕顶边。 */
export function caretAlignTargetTop(contentTop: number, blockTop: number): number {
	return contentTop + blockTop;
}

/** delta = lineScreenTop - targetTop；任一非有限返回 null（调用方停止收敛）。 */
export function computeBlockAlignDelta(
	lineScreenTop: number,
	targetTop: number,
): number | null {
	if (!Number.isFinite(lineScreenTop) || !Number.isFinite(targetTop)) {
		return null;
	}
	const delta = lineScreenTop - targetTop;
	return Number.isFinite(delta) ? delta : null;
}

/**
 * 在预览 DOM 仍存活时捕获点击落点：相对命中内容块**内容盒**左上角的 `{dx, dy}`，
 * `extra` 原样并入（Section 正文的源码行号区间 / 渲染前缀字符数等）。
 */
export function pointFromEvent(
	el: Element | null | undefined,
	event: MouseEvent,
	extra?: Partial<
		Pick<
			EditCaretPoint,
			'srcStartLine' | 'srcEndLine' | 'renderedOffset' | 'renderedText'
		>
	>,
): EditCaretPoint | null {
	if (!el) {
		return null;
	}
	try {
		const box = measureContentBox(el);
		if (!box) {
			return null;
		}
		const rel = pointRelativeToBox(box, event.clientX, event.clientY);
		if (!rel) {
			return null;
		}
		const point: EditCaretPoint = { ...rel, ...(extra ?? {}) };
		const block = nearestCaretBlock(event.target, el);
		if (block) {
			try {
				let blockRectTop = block.getBoundingClientRect().top;
				let basisBox: CaretBoxMetrics | null = box;
				// 几何门禁（[[Plan-20261222-132149]] §3.2）：优先以任务视图外滚容器为基准，
				// 把块顶边换算成滚动内容坐标；找不到容器时退回命中内容块内容盒。
				const scrollEl = findCaretScrollContainer(el);
				if (scrollEl) {
					const scrollBox = measureContentBox(scrollEl);
					if (scrollBox) {
						const scrollTop =
							typeof (scrollEl as HTMLElement).scrollTop === 'number'
								? (scrollEl as HTMLElement).scrollTop
								: 0;
						basisBox = scrollBox;
						blockRectTop += scrollTop;
					}
				}
				const blockTop = blockTopFromRect({ top: blockRectTop }, basisBox);
				if (blockTop !== null) {
					point.blockTop = blockTop;
				}
			} catch {
				/* 拿不到块几何：省略 blockTop，走旧对齐链路 */
			}
		}
		return point;
	} catch {
		return null;
	}
}

/**
 * 在已挂载的编辑器上按相对点定位：用 `hostEl` 内容盒还原视口坐标 →
 * CM6 `posAtCoords` → `handle.setCursor`。成功返回 `true`；拿不到编辑器 /
 * 节点 / 命中失败 / 抛错返回 `false`（调用方保持挂载默认落点）。
 */
export function placeCaretByPoint(
	handle: EmbeddedEditorHandle | null | undefined,
	hostEl: Element | null | undefined,
	point: EditCaretPoint | null | undefined,
	options?: { scrollIntoView?: boolean },
): boolean {
	if (!handle || !hostEl || !point) {
		return false;
	}
	try {
		const cm = handle.getEditorView();
		if (!cm) {
			return false;
		}
		const box = measureContentBox(hostEl);
		if (!box) {
			return false;
		}
		const x = box.left + box.clientLeft + box.paddingLeft + point.dx;
		const y = box.top + box.clientTop + box.paddingTop + point.dy;
		if (!Number.isFinite(x) || !Number.isFinite(y)) {
			return false;
		}
		const pos = cm.posAtCoords({ x, y });
		if (typeof pos !== 'number') {
			return false;
		}
		if (options?.scrollIntoView === undefined) {
			handle.setCursor(pos);
		} else {
			handle.setCursor(pos, { scrollIntoView: options.scrollIntoView });
		}
		return true;
	} catch {
		return false;
	}
}

// ---------------------------------------------------------------------------
// Section 正文：预览渲染文本前缀 → 源码 markdown 偏移
// ---------------------------------------------------------------------------

interface LineRange {
	start: number;
	end: number;
}

interface BlockContent {
	start: number;
	end: number;
	skipLine: boolean;
	heading: boolean;
}

type InlineScanResult =
	| { kind: 'ok'; visible: number }
	| { kind: 'done'; offset: number }
	| { kind: 'null' };

interface Delimiter {
	char: string;
	index: number;
	length: number;
}

function splitLineRanges(source: string): LineRange[] {
	const ranges: LineRange[] = [];
	let start = 0;
	for (let i = 0; i < source.length; i += 1) {
		if (source.charAt(i) === '\n') {
			ranges.push({ start, end: i });
			start = i + 1;
		}
	}
	ranges.push({ start, end: source.length });
	return ranges;
}

function isAsciiPunctuation(ch: string): boolean {
	return /[!-/:-@[-`{-~]/.test(ch);
}

function isSpaceChar(ch: string): boolean {
	return ch === '' || /\s/.test(ch);
}

function findClosingBracket(
	source: string,
	openIndex: number,
	endIndex: number,
): number {
	let depth = 0;
	for (let i = openIndex; i < endIndex; i += 1) {
		const ch = source.charAt(i);
		if (ch === '\\') {
			i += 1;
			continue;
		}
		if (ch === '[') {
			depth += 1;
		} else if (ch === ']') {
			depth -= 1;
			if (depth === 0) {
				return i;
			}
		}
	}
	return -1;
}

/**
 * 剥离行首不可见块级语法（缩进 / 引用 `>` / 列表标记 / 任务框 / ATX 标题 `#` /
 * 分隔线）；遇到表格、callout、围栏代码、HTML 等复杂结构返回 `null`。
 */
function stripBlockPrefix(
	source: string,
	lineStart: number,
	lineEnd: number,
): BlockContent | null {
	let p = lineStart;
	while (p < lineEnd && (source.charAt(p) === ' ' || source.charAt(p) === '\t')) {
		p += 1;
	}
	// 引用前缀（可多层）
	while (p < lineEnd) {
		let q = p;
		while (q < lineEnd && source.charAt(q) === ' ') {
			q += 1;
		}
		if (q < lineEnd && source.charAt(q) === '>') {
			p = q + 1;
			if (p < lineEnd && source.charAt(p) === ' ') {
				p += 1;
			}
			while (
				p < lineEnd &&
				(source.charAt(p) === ' ' || source.charAt(p) === '\t')
			) {
				p += 1;
			}
			continue;
		}
		break;
	}

	const first = source.charAt(p);
	// 围栏代码块：复杂结构，回退
	if (first === '`' || first === '~') {
		let q = p;
		while (q < lineEnd && source.charAt(q) === first) {
			q += 1;
		}
		if (q - p >= 3) {
			return null;
		}
	}
	// Obsidian callout / 嵌入
	if (source.startsWith('[!', p)) {
		return null;
	}
	// HTML 块 / 内联标签（闭合 HTML 注释交由 scanInlineRange 精确跳过，不在此整段回退）
	if (first === '<') {
		const next = source.charAt(p + 1);
		if (
			next !== '' &&
			/[A-Za-z/!]/.test(next) &&
			!source.startsWith('<!--', p)
		) {
			return null;
		}
	}

	const rest = source.slice(p, lineEnd);
	// 分隔线 / setext 下划线：整行不可见
	if (/^([-*_])(?:\s*\1){2,}\s*$/.test(rest)) {
		return { start: p, end: p, skipLine: true, heading: false };
	}
	if (/^[=-]{2,}\s*$/.test(rest)) {
		return { start: p, end: p, skipLine: true, heading: false };
	}

	let start = p;
	let end = lineEnd;
	let heading = false;

	const headingMatch = /^(#{1,6})(?:[ \t]+|$)/.exec(rest);
	if (headingMatch) {
		heading = true;
		start = p + headingMatch[0].length;
	} else {
		const ulMatch = /^([-+*])(?:[ \t]+|$)/.exec(rest);
		const olMatch = /^(\d{1,9})([.)])(?:[ \t]+|$)/.exec(rest);
		const listMatch = ulMatch ?? olMatch;
		if (listMatch) {
			start += listMatch[0].length;
			// 任务框 `- [ ] ` / `- [x] `：渲染为 <input>，textContent 无文本
			const taskMatch = /^\[([ xX])\](?:[ \t]+|$)/.exec(
				source.slice(start, end),
			);
			if (taskMatch) {
				start += taskMatch[0].length;
			}
		}
	}

	// 行尾空白不可见
	while (
		end > start &&
		(source.charAt(end - 1) === ' ' || source.charAt(end - 1) === '\t')
	) {
		end -= 1;
	}
	// 行尾硬换行标记 `\`（非转义）
	if (end > start && source.charAt(end - 1) === '\\') {
		const before = end - 2 >= start ? source.charAt(end - 2) : '';
		if (before !== '\\') {
			end -= 1;
		}
	}
	if (heading) {
		const content = source.slice(start, end);
		const closing = /[ \t]+#+[ \t]*$/.exec(content);
		if (closing) {
			end = start + closing.index;
		} else if (/^#+[ \t]*$/.test(content)) {
			end = start;
		}
	}

	return { start, end, skipLine: false, heading };
}

interface DecodedEntity {
	length: number;
	char: string;
}

/**
 * 解析源码 `index` 处的 HTML 实体：返回 `undefined` = 看起来不是实体（按字面量），
 * `null` = 是实体但不认识（映射返回 `null` 走回退），否则给出源码长度与解码字符。
 */
function decodeHtmlEntityAt(
	source: string,
	index: number,
	end: number,
): DecodedEntity | null | undefined {
	if (source.charAt(index) !== '&') {
		return undefined;
	}
	const semi = source.indexOf(';', index + 1);
	if (semi < 0 || semi >= end || semi - index > 12) {
		return undefined;
	}
	const body = source.slice(index + 1, semi);
	if (!/^(?:[A-Za-z][A-Za-z0-9]{1,10}|#\d{1,7}|#x[0-9A-Fa-f]{1,6})$/.test(body)) {
		return undefined;
	}
	const length = semi - index + 1;
	switch (body) {
		case 'amp':
			return { length, char: '&' };
		case 'lt':
			return { length, char: '<' };
		case 'gt':
			return { length, char: '>' };
		case 'quot':
			return { length, char: '"' };
		case 'apos':
			return { length, char: "'" };
		case 'nbsp':
			return { length, char: '\u00a0' };
		default:
			break;
	}
	let codePoint: number | null = null;
	if (/^#x[0-9A-Fa-f]+$/.test(body)) {
		codePoint = Number.parseInt(body.slice(2), 16);
	} else if (/^#\d+$/.test(body)) {
		codePoint = Number.parseInt(body.slice(1), 10);
	}
	if (codePoint === null || !Number.isFinite(codePoint)) {
		return null;
	}
	if (codePoint < 0 || codePoint > 0x10ffff) {
		return null;
	}
	try {
		return { length, char: String.fromCodePoint(codePoint) };
	} catch {
		return null;
	}
}

function scanInlineRange(
	source: string,
	start: number,
	end: number,
	renderedText: string,
	visible: number,
	renderedOffset: number,
): InlineScanResult {
	const len = end - start;
	if (len <= 0) {
		return { kind: 'ok', visible };
	}
	const at = (idx: number): string => source.charAt(start + idx);
	const hidden = new Array<boolean>(len).fill(false);
	const open: Delimiter[] = [];
	const entities = new Map<number, DecodedEntity>();

	// 第一遍：标记不可见语法（强调 / 高亮 / 注释 / 行内代码 / 转义 / wikilink / 实体），
	// 并记录最早的复杂结构位置（只看点击前缀之前的部分：目标前缀之后的复杂结构不影响结果）。
	let complexAt: number | null = null;
	let i = 0;
	while (i < len) {
		const ch = at(i);
		if (ch === '\\') {
			const next = at(i + 1);
			if (i + 1 < len && isAsciiPunctuation(next)) {
				hidden[i] = true;
				i += 2;
				continue;
			}
			i += 1;
			continue;
		}
		if (ch === '`') {
			let run = 1;
			while (i + run < len && at(i + run) === '`') {
				run += 1;
			}
			let j = i + run;
			let close = -1;
			while (j < len) {
				if (at(j) === '`') {
					let r = 1;
					while (j + r < len && at(j + r) === '`') {
						r += 1;
					}
					if (r === run) {
						close = j;
						break;
					}
					j += r;
				} else {
					j += 1;
				}
			}
			if (close >= 0) {
				for (let k = 0; k < run; k += 1) {
					hidden[i + k] = true;
					hidden[close + k] = true;
				}
				// 代码内容按字面量处理，不参与强调配对
				i = close + run;
			} else {
				i += run;
			}
			continue;
		}
		if (ch === '!' && at(i + 1) === '[') {
			complexAt = i;
			break;
		}
		if (ch === '%' && at(i + 1) === '%') {
			const close = source.indexOf('%%', start + i + 2);
			if (close >= 0 && close + 1 < end) {
				const closeIdx = close - start;
				for (let k = i; k <= closeIdx + 1; k += 1) {
					hidden[k] = true;
				}
				i = closeIdx + 2;
				continue;
			}
			i += 2;
			continue;
		}
		if (ch === '&') {
			const entity = decodeHtmlEntityAt(source, start + i, end);
			if (entity === null) {
				complexAt = i;
				break;
			}
			if (entity !== undefined) {
				entities.set(i, entity);
				i += entity.length;
				continue;
			}
			i += 1;
			continue;
		}
		if (ch === '|') {
			complexAt = i;
			break;
		}
		if (ch === '<') {
			// 闭合 HTML 注释在渲染中整体不可见：整段标 hidden 并跳过（行内代码已在前分支跳过）
			if (source.startsWith('<!--', start + i)) {
				const close = source.indexOf('-->', start + i + 4);
				if (close >= 0 && close + 3 <= end) {
					const closeIdx = close - start;
					for (let k = i; k <= closeIdx + 2; k += 1) {
						hidden[k] = true;
					}
					i = closeIdx + 3;
					continue;
				}
			}
			const next = at(i + 1);
			if (next !== '' && /[A-Za-z/!]/.test(next)) {
				complexAt = i;
				break;
			}
			i += 1;
			continue;
		}
		if (ch === '[') {
			if (at(i + 1) === '!') {
				complexAt = i;
				break;
			}
			if (at(i + 1) === '[') {
				const closeAbs = source.indexOf(']]', start + i + 2);
				if (closeAbs < 0 || closeAbs + 1 >= end) {
					complexAt = i;
					break;
				}
				const closeIdx = closeAbs - start;
				const pipeAbs = source.indexOf('|', start + i + 2);
				if (pipeAbs >= 0 && pipeAbs < closeAbs) {
					const pipeIdx = pipeAbs - start;
					for (let k = i; k <= pipeIdx; k += 1) {
						hidden[k] = true;
					}
				} else {
					hidden[i] = true;
					hidden[i + 1] = true;
				}
				hidden[closeIdx] = true;
				hidden[closeIdx + 1] = true;
				i = closeIdx + 2;
				continue;
			}
			const close = findClosingBracket(source, start + i, end);
			if (close >= 0) {
				const after = source.charAt(close + 1);
				if (after === '(' || after === '[' || after === ':') {
					complexAt = i;
					break;
				}
			}
			i += 1;
			continue;
		}
		if (ch === '*' || ch === '_' || ch === '~' || ch === '=') {
			let run = 1;
			while (i + run < len && at(i + run) === ch) {
				run += 1;
			}
			if (ch === '~' && run < 2) {
				i += run;
				continue;
			}
			if (ch === '=' && run !== 2) {
				i += run;
				continue;
			}
			const prev = i > 0 ? at(i - 1) : '';
			const next = i + run < len ? at(i + run) : '';
			const leftFlanking = next !== '' && !isSpaceChar(next);
			const rightFlanking = prev !== '' && !isSpaceChar(prev);
			let canOpen = leftFlanking;
			let canClose = rightFlanking;
			if (ch === '_') {
				const prevAlnum = /[A-Za-z0-9]/.test(prev);
				const nextAlnum = /[A-Za-z0-9]/.test(next);
				if (prevAlnum && nextAlnum) {
					canOpen = false;
					canClose = false;
				}
			}
			if (canClose) {
				let found = -1;
				for (let k = open.length - 1; k >= 0; k -= 1) {
					const del = open[k];
					if (del && del.char === ch) {
						found = k;
						break;
					}
				}
				if (found >= 0) {
					const opener = open[found];
					if (opener) {
						for (let k = 0; k < opener.length; k += 1) {
							hidden[opener.index + k] = true;
						}
						for (let k = 0; k < run; k += 1) {
							hidden[i + k] = true;
						}
						open.splice(found);
						i += run;
						continue;
					}
				}
			}
			if (canOpen) {
				open.push({ char: ch, index: i, length: run });
			}
			i += run;
			continue;
		}
		i += 1;
	}

	// 第二遍：逐可见字符与渲染文本比对；命中目标前缀长度即返回源码偏移。
	// 复杂结构之前若未命中目标 → 返回 null（回退块起始 / 末尾）。
	let cursor = visible;
	const limit = complexAt === null ? len : complexAt;
	for (let k = 0; k < limit; k += 1) {
		const entity = entities.get(k);
		if (entity) {
			if (renderedText.charAt(cursor) !== entity.char) {
				return { kind: 'null' };
			}
			cursor += 1;
			if (cursor === renderedOffset) {
				return { kind: 'done', offset: start + k + entity.length };
			}
			k += entity.length - 1;
			continue;
		}
		if (hidden[k] === true) {
			continue;
		}
		const ch = at(k);
		if (renderedText.charAt(cursor) !== ch) {
			return { kind: 'null' };
		}
		cursor += 1;
		if (cursor === renderedOffset) {
			return { kind: 'done', offset: start + k + 1 };
		}
	}
	if (complexAt !== null) {
		return { kind: 'null' };
	}
	return { kind: 'ok', visible: cursor };
}

/**
 * 预览渲染文本前缀长度 → 源码 markdown 偏移；复杂结构（表格 / callout / 嵌入 /
 * HTML / 链接）、文本不一致或越界返回 `null`（调用方回退块起始 / 末尾）。
 *
 * 仅扫描到目标前缀为止：点击处之后的复杂结构不影响结果。
 */
export function mapRenderedPrefixToSource(
	sourceMarkdown: string,
	renderedText: string,
	renderedOffset: number,
): number | null {
	if (!Number.isFinite(renderedOffset) || !Number.isInteger(renderedOffset)) {
		return null;
	}
	if (renderedOffset < 0) {
		return null;
	}
	if (renderedOffset === 0) {
		return 0;
	}
	if (renderedOffset > renderedText.length) {
		return null;
	}

	const lines = splitLineRanges(sourceMarkdown);
	let visible = 0;
	for (let li = 0; li < lines.length; li += 1) {
		const line = lines[li];
		if (!line) {
			continue;
		}
		const block = stripBlockPrefix(sourceMarkdown, line.start, line.end);
		if (!block) {
			return null;
		}
		if (!block.skipLine) {
			const result = scanInlineRange(
				sourceMarkdown,
				block.start,
				block.end,
				renderedText,
				visible,
				renderedOffset,
			);
			if (result.kind === 'null') {
				return null;
			}
			if (result.kind === 'done') {
				return result.offset;
			}
			visible = result.visible;
		}
		if (li < lines.length - 1 && visible < renderedOffset) {
			// 软换行：仅当渲染文本此处确实是换行时才计入可见字符
			if (renderedText.charAt(visible) === '\n') {
				visible += 1;
				if (visible === renderedOffset) {
					return line.end + 1;
				}
			}
		}
	}
	return null;
}

// ---------------------------------------------------------------------------
// 预览 DOM 快照与同源前缀计数（[[Plan-20261221-220922]] §3.2 #1）
// ---------------------------------------------------------------------------

/** 最小树节点接口：真实 DOM Node 天然满足；单测可喂普通对象。 */
export interface CaretSnapshotNode {
	nodeType: number;
	tagName?: string;
	textContent?: string | null;
	childNodes?: ArrayLike<CaretSnapshotNode>;
}

const SNAPSHOT_BLOCK_TAGS = new Set([
	'P',
	'DIV',
	'LI',
	'H1',
	'H2',
	'H3',
	'H4',
	'H5',
	'H6',
	'BLOCKQUOTE',
	'PRE',
	'UL',
	'OL',
	'TABLE',
	'TR',
	'TD',
	'TH',
	'SECTION',
	'ARTICLE',
	'HR',
]);

interface SnapshotState {
	parts: string[];
	length: number;
	started: boolean;
	pendingBreak: boolean;
	target: CaretSnapshotNode | null;
	targetOffset: number;
	found: boolean;
	prefix: number | null;
}

function snapshotFlushBreak(state: SnapshotState): void {
	if (!state.pendingBreak) {
		return;
	}
	state.pendingBreak = false;
	if (!state.started) {
		return;
	}
	const last = state.parts.length
		? (state.parts[state.parts.length - 1] ?? '')
		: '';
	if (last.endsWith('\n')) {
		return;
	}
	state.parts.push('\n');
	state.length += 1;
}

function snapshotAppend(state: SnapshotState, text: string): void {
	if (text.length === 0) {
		return;
	}
	snapshotFlushBreak(state);
	state.parts.push(text);
	state.length += text.length;
	state.started = true;
}

function snapshotMarkBreak(state: SnapshotState): void {
	if (state.started) {
		state.pendingBreak = true;
	}
}

function isSnapshotBlockElement(node: CaretSnapshotNode): boolean {
	const tag = typeof node.tagName === 'string' ? node.tagName.toUpperCase() : '';
	return (node.nodeType === 1 || tag !== '') && SNAPSHOT_BLOCK_TAGS.has(tag);
}

function walkSnapshotNode(
	node: CaretSnapshotNode,
	state: SnapshotState,
	skipBlankWhitespace = false,
): void {
	const type = node.nodeType;
	const tag = typeof node.tagName === 'string' ? node.tagName.toUpperCase() : '';
	const isText = type === 3;
	const isElement = type === 1 || tag !== '';
	if (isText) {
		const text = node.textContent ?? '';
		if (skipBlankWhitespace && /^\s*$/.test(text)) {
			if (state.target === node && !state.found) {
				// 块间空白不产生可见文本：命中此处时前缀固定到前一块末尾
				state.prefix = state.length;
				state.found = true;
			}
			return;
		}
		if (state.target === node && !state.found) {
			snapshotFlushBreak(state);
			const offset = Math.max(0, Math.min(state.targetOffset, text.length));
			state.prefix = state.length + offset;
			state.found = true;
		}
		snapshotAppend(state, text);
		return;
	}
	if (tag === 'BR') {
		if (state.target === node && !state.found) {
			snapshotFlushBreak(state);
			state.prefix = state.length;
			state.found = true;
		}
		snapshotFlushBreak(state);
		if (state.started) {
			state.parts.push('\n');
			state.length += 1;
		}
		state.pendingBreak = false;
		return;
	}
	const isBlock = isElement && SNAPSHOT_BLOCK_TAGS.has(tag);
	if (isBlock) {
		snapshotMarkBreak(state);
	}
	const children = node.childNodes;
	const hasBlockChild = children
		? Array.prototype.some.call(children, (child: CaretSnapshotNode | null) =>
				child ? isSnapshotBlockElement(child) : false,
		  )
		: false;
	const isTargetEl =
		state.target === node && !isText && !state.found && state.target !== null;
	const targetOffset = state.targetOffset;
	if (children && children.length > 0) {
		for (let i = 0; i < children.length; i += 1) {
			if (isTargetEl && !state.found && i === targetOffset) {
				snapshotFlushBreak(state);
				state.prefix = state.length;
				state.found = true;
			}
			const child = children[i];
			if (child) {
				walkSnapshotNode(child, state, hasBlockChild);
			}
		}
		if (isTargetEl && !state.found && targetOffset >= children.length) {
			snapshotFlushBreak(state);
			state.prefix = state.length;
			state.found = true;
		}
	} else if (isTargetEl && !state.found) {
		snapshotFlushBreak(state);
		state.prefix = state.length;
		state.found = true;
	}
	if (isBlock) {
		snapshotMarkBreak(state);
	}
}

function buildSnapshot(
	root: CaretSnapshotNode,
	target: CaretSnapshotNode | null,
	targetOffset: number,
): { text: string; prefix: number | null } {
	const state: SnapshotState = {
		parts: [],
		length: 0,
		started: false,
		pendingBreak: false,
		target,
		targetOffset,
		found: false,
		prefix: null,
	};
	walkSnapshotNode(root, state);
	return { text: state.parts.join(''), prefix: state.found ? state.prefix : null };
}

/** 生成渲染文本快照：文本节点原样、`<br>` → `\n`、块级元素边界插入 `\n`。 */
export function renderedTextFromTree(root: CaretSnapshotNode): string {
	return buildSnapshot(root, null, 0).text;
}

/** 从同一棵树、同一套 walk 计数，算目标 (node, offset) 在快照中的前缀字符数。 */
export function renderedPrefixFromTree(
	root: CaretSnapshotNode,
	target: CaretSnapshotNode,
	targetOffset: number,
): number | null {
	if (!target || !Number.isFinite(targetOffset)) {
		return null;
	}
	return buildSnapshot(root, target, Math.max(0, Math.trunc(targetOffset)))
		.prefix;
}

/** 真实 DOM 薄封装：与 `renderedTextFromTree` 共用同一规则。 */
export function snapshotRenderedText(root: Node): string {
	try {
		if (!root) {
			return '';
		}
		return renderedTextFromTree(root);
	} catch {
		return '';
	}
}

/** 真实 DOM 薄封装：从同一棵树算目标 (node, offset) 的前缀字符数。 */
export function renderedPrefixOffset(
	root: Node,
	target: Node,
	targetOffset: number,
): number | null {
	try {
		if (!root || !target) {
			return null;
		}
		return renderedPrefixFromTree(root, target, targetOffset);
	} catch {
		return null;
	}
}

// ---------------------------------------------------------------------------
// 映射失败回退阶梯：字符 → 词锚点 → 行首（[[Plan-20261221-220922]] §3.2 #3）
// ---------------------------------------------------------------------------

interface RenderedLineLocation {
	lineStart: number;
	lineEnd: number;
	blockStart: number;
	blockEnd: number;
	visibleEnd: number;
}

/** 宽松估算一行源码的可见字符数（仅用于回退定位行，不要求与渲染文本逐字一致）。 */
function countVisibleCharsInLine(
	source: string,
	start: number,
	end: number,
): number {
	let count = 0;
	let i = start;
	while (i < end) {
		const ch = source.charAt(i);
		if (ch === '\\' && i + 1 < end && isAsciiPunctuation(source.charAt(i + 1))) {
			count += 1;
			i += 2;
			continue;
		}
		if (ch === '%' && source.charAt(i + 1) === '%') {
			const close = source.indexOf('%%', i + 2);
			if (close >= 0 && close + 1 < end) {
				i = close + 2;
				continue;
			}
			count += 2;
			i += 2;
			continue;
		}
		if (ch === '<' && source.startsWith('<!--', i)) {
			const close = source.indexOf('-->', i + 4);
			if (close >= 0 && close + 2 < end) {
				i = close + 3;
				continue;
			}
			count += 4;
			i += 4;
			continue;
		}
		if (ch === '`') {
			let run = 1;
			while (i + run < end && source.charAt(i + run) === '`') {
				run += 1;
			}
			let j = i + run;
			let close = -1;
			while (j < end) {
				if (source.charAt(j) === '`') {
					let r = 1;
					while (j + r < end && source.charAt(j + r) === '`') {
						r += 1;
					}
					if (r === run) {
						close = j;
						break;
					}
					j += r;
				} else {
					j += 1;
				}
			}
			if (close >= 0) {
				count += close - (i + run);
				i = close + run;
				continue;
			}
			count += run;
			i += run;
			continue;
		}
		if (ch === '<') {
			const next = source.charAt(i + 1);
			if (next !== '' && /[A-Za-z/!]/.test(next)) {
				const close = source.indexOf('>', i + 1);
				if (close >= 0 && close < end) {
					i = close + 1;
					continue;
				}
			}
			count += 1;
			i += 1;
			continue;
		}
		if (ch === '&') {
			const entity = decodeHtmlEntityAt(source, i, end);
			if (entity) {
				count += 1;
				i += entity.length;
				continue;
			}
			count += 1;
			i += 1;
			continue;
		}
		if (ch === '[' && source.charAt(i + 1) === '[') {
			const close = source.indexOf(']]', i + 2);
			if (close >= 0 && close + 1 < end) {
				const content = source.slice(i + 2, close);
				const pipe = content.indexOf('|');
				count += pipe >= 0 ? content.length - pipe - 1 : content.length;
				i = close + 2;
				continue;
			}
		}
		if (ch === '*' || ch === '_' || ch === '~' || ch === '=') {
			let run = 1;
			while (i + run < end && source.charAt(i + run) === ch) {
				run += 1;
			}
			if (ch === '=' && run !== 2) {
				count += run;
				i += run;
				continue;
			}
			if (ch === '~' && run < 2) {
				count += run;
				i += run;
				continue;
			}
			i += run;
			continue;
		}
		count += 1;
		i += 1;
	}
	return count;
}

function locateLineForRenderedOffset(
	sourceMarkdown: string,
	renderedText: string,
	renderedOffset: number,
): RenderedLineLocation | null {
	if (!Number.isFinite(renderedOffset) || !Number.isInteger(renderedOffset)) {
		return null;
	}
	if (renderedOffset < 0 || renderedOffset > renderedText.length) {
		return null;
	}
	const lines = splitLineRanges(sourceMarkdown);
	let visible = 0;
	for (let li = 0; li < lines.length; li += 1) {
		const line = lines[li];
		if (!line) {
			continue;
		}
		const block = stripBlockPrefix(sourceMarkdown, line.start, line.end);
		if (!block) {
			return null;
		}
		if (!block.skipLine) {
			const count = countVisibleCharsInLine(
				sourceMarkdown,
				block.start,
				block.end,
			);
			const startVis = visible;
			const endVis = visible + count;
			if (renderedOffset >= startVis && renderedOffset <= endVis) {
				return {
					lineStart: line.start,
					lineEnd: line.end,
					blockStart: block.start,
					blockEnd: block.end,
					visibleEnd: endVis,
				};
			}
			visible = endVis;
		}
		if (li < lines.length - 1 && renderedText.charAt(visible) === '\n') {
			visible += 1;
		}
	}
	return null;
}

/** 在渲染文本点击位置周围取一个词，在源码对应行里找唯一 / 最后一次出现。 */
export function wordAnchorSourceOffset(
	sourceMarkdown: string,
	renderedText: string,
	renderedOffset: number,
): number | null {
	if (!Number.isFinite(renderedOffset) || !Number.isInteger(renderedOffset)) {
		return null;
	}
	if (renderedOffset < 0 || renderedOffset > renderedText.length) {
		return null;
	}
	const isWordChar = (ch: string): boolean =>
		ch !== '' && /[\p{L}\p{N}_]/u.test(ch);
	let left = renderedOffset;
	let leftCount = 0;
	while (left > 0 && leftCount < 4 && isWordChar(renderedText.charAt(left - 1))) {
		left -= 1;
		leftCount += 1;
	}
	let right = renderedOffset;
	let rightCount = 0;
	while (
		right < renderedText.length &&
		rightCount < 4 &&
		isWordChar(renderedText.charAt(right))
	) {
		right += 1;
		rightCount += 1;
	}
	const word = renderedText.slice(left, right);
	if (word.length < 2) {
		return null;
	}
	const location = locateLineForRenderedOffset(
		sourceMarkdown,
		renderedText,
		renderedOffset,
	);
	if (!location) {
		return null;
	}
	let last = -1;
	let index = sourceMarkdown.indexOf(word, location.blockStart);
	while (index >= 0 && index + word.length <= location.blockEnd) {
		last = index;
		index = sourceMarkdown.indexOf(word, index + 1);
	}
	if (last < 0) {
		return null;
	}
	const within = renderedOffset - left;
	return last + Math.min(Math.max(within, 0), word.length);
}

/** 最后一个非跳过（可见）源码行的定位信息；无可见行返回 `null`。 */
function lastVisibleLineLocation(
	sourceMarkdown: string,
): RenderedLineLocation | null {
	const lines = splitLineRanges(sourceMarkdown);
	let last: RenderedLineLocation | null = null;
	for (let li = 0; li < lines.length; li += 1) {
		const line = lines[li];
		if (!line) {
			continue;
		}
		if (line.end <= line.start) {
			continue;
		}
		const block = stripBlockPrefix(sourceMarkdown, line.start, line.end);
		if (!block || block.skipLine) {
			continue;
		}
		last = {
			lineStart: line.start,
			lineEnd: line.end,
			blockStart: block.start,
			blockEnd: block.end,
			visibleEnd: 0,
		};
	}
	return last;
}

/** 行 / 块级回退：行尾归属本行行尾，越界 clamp 到末行行尾，其余返回行首（跳过块前缀后）。 */
export function lineStartFallbackOffset(
	sourceMarkdown: string,
	renderedText: string,
	renderedOffset: number,
): number | null {
	const location = locateLineForRenderedOffset(
		sourceMarkdown,
		renderedText,
		renderedOffset,
	);
	if (location) {
		return renderedOffset === location.visibleEnd
			? location.blockEnd
			: location.blockStart;
	}
	if (!Number.isFinite(renderedOffset) || !Number.isInteger(renderedOffset)) {
		return null;
	}
	if (renderedOffset < 0) {
		return null;
	}
	const last = lastVisibleLineLocation(sourceMarkdown);
	return last ? last.blockEnd : null;
}

/** 统一回退阶梯：字符映射 → 词锚点 → 行首；返回 `{ offset, level }`。 */
export function resolveCaretOffsetInSource(
	sourceMarkdown: string,
	renderedText: string,
	renderedOffset: number,
): { offset: number; level: 'char' | 'word' | 'line' } | null {
	const charOffset = mapRenderedPrefixToSource(
		sourceMarkdown,
		renderedText,
		renderedOffset,
	);
	if (charOffset !== null) {
		return { offset: charOffset, level: 'char' };
	}
	const wordOffset = wordAnchorSourceOffset(
		sourceMarkdown,
		renderedText,
		renderedOffset,
	);
	if (wordOffset !== null) {
		return { offset: wordOffset, level: 'word' };
	}
	const lineOffset = lineStartFallbackOffset(
		sourceMarkdown,
		renderedText,
		renderedOffset,
	);
	if (lineOffset !== null) {
		return { offset: lineOffset, level: 'line' };
	}
	return null;
}

/**
 * `initialValue`（= Section 正文各行的 `\n` 拼接）中，文件行 `targetLine` 的起始偏移。
 * `sectionStartLine` 是标题行（0 基）；正文首行 = `sectionStartLine + 1`。
 * 越界 / 非法返回 `null`。
 */
export function offsetOfLineInSectionBody(
	sectionBody: string,
	sectionStartLine: number,
	targetLine: number,
): number | null {
	if (!Number.isFinite(sectionStartLine) || !Number.isFinite(targetLine)) {
		return null;
	}
	const bodyStartLine = sectionStartLine + 1;
	const index = targetLine - bodyStartLine;
	if (index < 0) {
		return null;
	}
	const lines = sectionBody.split('\n');
	if (index >= lines.length) {
		return null;
	}
	let offset = 0;
	for (let i = 0; i < index; i += 1) {
		offset += (lines[i]?.length ?? 0) + 1;
	}
	return offset;
}

export interface CaretPointHit {
	node: Node;
	offset: number;
}

/**
 * 用浏览器 caret-from-point API 取点击处的（文本节点 / 元素节点 + 偏移）。
 * 特性探测 `caretRangeFromPoint` / `caretPositionFromPoint` 二选一，整段 try/catch。
 */
export function caretOffsetFromPoint(
	x: number,
	y: number,
	doc?: Document | null,
): CaretPointHit | null {
	try {
		const targetDoc =
			doc ?? (typeof activeDocument === 'undefined' ? null : activeDocument);
		if (!targetDoc) {
			return null;
		}
		const extended = targetDoc as unknown as {
			caretRangeFromPoint?: (px: number, py: number) => Range | null;
			caretPositionFromPoint?: (
				px: number,
				py: number,
			) => { offsetNode: Node; offset: number } | null;
		};
		if (typeof extended.caretRangeFromPoint === 'function') {
			const range = extended.caretRangeFromPoint(x, y);
			if (range?.startContainer) {
				return { node: range.startContainer, offset: range.startOffset };
			}
		}
		if (typeof extended.caretPositionFromPoint === 'function') {
			const pos = extended.caretPositionFromPoint(x, y);
			if (pos?.offsetNode) {
				return { node: pos.offsetNode, offset: pos.offset };
			}
		}
		return null;
	} catch {
		return null;
	}
}

/**
 * 点击时捕获落点：像素几何 + caret-from-point 换算出的逻辑源码偏移（卡片标题 /
 * 续写区 / 放大态共用）。同步完成，任何环节失败都静默降级为只含 `{dx,dy}` 的
 * 基础落点（由 `placeCaretByPoint` 兜底）。
 */
export function captureClickCaret(
	contentEl: Element | null | undefined,
	event: MouseEvent,
	options?: {
		/** 编辑器 initialValue 的源文本（标题 item.text / 续写 dedent 后 Markdown）；缺省不做源码映射 */
		sourceText?: string;
		extra?: Partial<
			Pick<
				EditCaretPoint,
				'srcStartLine' | 'srcEndLine' | 'renderedOffset' | 'renderedText'
			>
		>;
		/** 可注入 Document，便于单测；缺省 contentEl.ownerDocument */
		doc?: Document | null;
	},
): EditCaretPoint | null {
	if (!contentEl) {
		return null;
	}
	const base = pointFromEvent(contentEl, event, options?.extra);
	if (!base) {
		return null;
	}
	try {
		const doc = options?.doc ?? contentEl.ownerDocument ?? null;
		const hit = caretOffsetFromPoint(event.clientX, event.clientY, doc);
		if (!hit) {
			return base;
		}
		if (!contentEl.contains(hit.node)) {
			return base;
		}
		const renderedText = snapshotRenderedText(contentEl);
		const renderedOffset = renderedPrefixOffset(
			contentEl,
			hit.node,
			hit.offset,
		);
		if (renderedOffset === null) {
			return base;
		}
		const point: EditCaretPoint = { ...base, renderedText, renderedOffset };
		if (typeof options?.sourceText === 'string') {
			const resolved = resolveCaretOffsetInSource(
				options.sourceText,
				renderedText,
				renderedOffset,
			);
			if (resolved) {
				point.sourceOffset = resolved.offset;
				if (resolved.level === 'line') {
					point.blockOffset = resolved.offset;
				}
			}
		}
		return point;
	} catch {
		return base;
	}
}

/**
 * 挂载后应用落点：`sourceOffset` 优先（直接 `setCursor`）→ `placeCaretByPoint`
 * 像素兜底。成功返回 `true`；缺 handle / point 返回 `false`。
 */
export function applyCaretPoint(
	handle: EmbeddedEditorHandle | null | undefined,
	hostEl: Element | null | undefined,
	point: EditCaretPoint | null | undefined,
	options?: { scrollIntoView?: boolean },
): boolean {
	if (!handle || !point) {
		return false;
	}
	try {
		if (
			typeof point.sourceOffset === 'number' &&
			Number.isFinite(point.sourceOffset)
		) {
			if (options?.scrollIntoView === undefined) {
				handle.setCursor(point.sourceOffset);
			} else {
				handle.setCursor(point.sourceOffset, {
					scrollIntoView: options.scrollIntoView,
				});
			}
			return true;
		}
		return placeCaretByPoint(handle, hostEl, point, options);
	} catch {
		return false;
	}
}

