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
		return { ...rel, ...(extra ?? {}) };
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
		handle.setCursor(pos);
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
	// HTML 块 / 内联标签
	if (first === '<') {
		const next = source.charAt(p + 1);
		if (next !== '' && /[A-Za-z/!]/.test(next)) {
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

	// 第一遍：标记不可见语法（强调 / 行内代码 / 转义），并记录最早的复杂结构位置
	// （只看点击前缀之前的部分：目标前缀之后的复杂结构不影响结果）。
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
		if (ch === '|') {
			complexAt = i;
			break;
		}
		if (ch === '<') {
			const next = at(i + 1);
			if (next !== '' && /[A-Za-z/!]/.test(next)) {
				complexAt = i;
				break;
			}
			i += 1;
			continue;
		}
		if (ch === '[') {
			if (at(i + 1) === '[' || at(i + 1) === '!') {
				complexAt = i;
				break;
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
		if (ch === '*' || ch === '_' || ch === '~') {
			let run = 1;
			while (i + run < len && at(i + run) === ch) {
				run += 1;
			}
			if (ch === '~' && run < 2) {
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

