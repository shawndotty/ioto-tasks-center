/**
 * 条目模板动作占位符的目标适配层（[[Plan-20261215-140833]] 阶段 4）。
 *
 * 集中处理「找输入目标 + 插入文本 / 发送受限按键」，不把 DOM 细节散到派发层。
 * 目标优先级：当前焦点可编辑控件（`.cm-content` / `<input>` / `<textarea>` /
 * `contenteditable`）→ 新条目的活内嵌编辑器（card / continuation / section）→ `none`。
 * 只读 `TaskViewHost` 状态，不直写视图字段；任何异常在内部消化并返回 `false`。
 */

import { EditorView } from '@codemirror/view';
import type { App } from 'obsidian';

import type { EntryTemplateKeySpec } from '../../tasks-center/task-entry-template-command';
import type { EmbeddedEditorHandle } from './embedded-editor';
import { resolveEditingKind } from './task-view-editing-state';
import type { TaskViewHost } from './task-view-host';

export type EntryTemplateActionTarget =
	| { kind: 'embedded'; handle: EmbeddedEditorHandle }
	| {
			kind: 'dom-input';
			element: HTMLInputElement | HTMLTextAreaElement;
	  }
	| { kind: 'contenteditable'; element: HTMLElement }
	| { kind: 'cm-editor'; element: HTMLElement }
	| { kind: 'none' };

interface WindowLike {
	KeyboardEvent?: typeof KeyboardEvent;
	Event?: typeof Event;
	InputEvent?: typeof InputEvent;
	getSelection?: () => Selection | null;
}

interface ActiveEditorLike {
	containerEl?: Element;
	editor?: {
		replaceSelection?: (text: string) => void;
		cm?: { dom?: Element };
	};
}

const FOREIGN_PRESSABLE_KEYS: ReadonlySet<string> = new Set([
	'Enter',
	'Escape',
	'ArrowUp',
	'ArrowDown',
	'ArrowLeft',
	'ArrowRight',
]);

function resolveGlobalDocument(): Document | null {
	// eslint-disable-next-line obsidianmd/prefer-active-doc -- 仅作无 view.contentEl.ownerDocument 时兜底，且单测无 activeDocument
	return typeof document === 'undefined' ? null : document;
}

function resolveOwnerDocument(view: TaskViewHost): Document | null {
	try {
		const contentEl = view.contentEl as HTMLElement | undefined;
		const fromView = contentEl?.ownerDocument;
		if (fromView) {
			return fromView;
		}
	} catch {
		/* ignore */
	}
	return resolveGlobalDocument();
}

/** 外部入口的文档解析：优先 activeDocument（popout 安全），再全局 document。 */
function resolveDocumentForApp(app: App): Document | null {
	try {
		if (typeof activeDocument !== 'undefined' && activeDocument) {
			return activeDocument;
		}
	} catch {
		/* ignore */
	}
	const globalDoc = resolveGlobalDocument();
	if (globalDoc) {
		return globalDoc;
	}
	try {
		const workspace = app?.workspace as unknown as
			| { containerEl?: { ownerDocument?: Document } | null }
			| undefined;
		return workspace?.containerEl?.ownerDocument ?? null;
	} catch {
		return null;
	}
}

function windowFromDocument(doc: Document | null): WindowLike | null {
	if (doc?.defaultView) {
		return doc.defaultView;
	}
	if (typeof window === 'undefined') {
		return null;
	}
	return window;
}

function safeContains(parent: Element, child: Node): boolean {
	try {
		return typeof parent.contains === 'function' && parent.contains(child);
	} catch {
		return false;
	}
}

function handleContainsElement(
	handle: EmbeddedEditorHandle,
	element: Element,
): boolean {
	try {
		return (
			typeof handle.containsElement === 'function' &&
			handle.containsElement(element)
		);
	} catch {
		return false;
	}
}

function findCmContent(element: Element): HTMLElement | null {
	try {
		const closest =
			typeof element.closest === 'function'
				? element.closest('.cm-content')
				: null;
		if (closest) {
			return closest as HTMLElement;
		}
		const classList = (element as HTMLElement).classList;
		if (classList?.contains?.('cm-content')) {
			return element as HTMLElement;
		}
	} catch {
		/* ignore */
	}
	return null;
}

function resolveActiveEmbeddedHandle(
	view: TaskViewHost,
): EmbeddedEditorHandle | null {
	const kind = resolveEditingKind(view);
	if (kind === 'card') {
		return view.editingHandle ?? null;
	}
	if (kind === 'continuation') {
		return view.continuationHandle ?? null;
	}
	if (kind === 'section') {
		return view.sectionEditHandle ?? null;
	}
	return null;
}

function isDomInputElement(
	element: Element,
): element is HTMLInputElement | HTMLTextAreaElement {
	const tagName = (element.tagName ?? '').toLowerCase();
	if (tagName !== 'input' && tagName !== 'textarea') {
		return false;
	}
	const input = element as HTMLInputElement | HTMLTextAreaElement;
	return input.disabled !== true && input.readOnly !== true;
}

function isContentEditableElement(element: Element): boolean {
	try {
		const attr = element.getAttribute?.('contenteditable');
		if (attr !== null && attr !== undefined) {
			const normalized = attr.trim().toLowerCase();
			if (
				normalized === 'true' ||
				normalized === '' ||
				normalized === 'plaintext-only'
			) {
				return true;
			}
			if (normalized === 'false') {
				return false;
			}
		}
	} catch {
		/* ignore */
	}
	const htmlEl = element as HTMLElement;
	return htmlEl.isContentEditable === true;
}

function classifyFocusedElement(
	active: Element,
): EntryTemplateActionTarget | null {
	const cmContent = findCmContent(active);
	if (cmContent) {
		return { kind: 'cm-editor', element: cmContent };
	}
	if (isDomInputElement(active)) {
		return { kind: 'dom-input', element: active };
	}
	if (isContentEditableElement(active)) {
		return { kind: 'contenteditable', element: active as HTMLElement };
	}
	return null;
}

function classifyActiveElement(
	view: TaskViewHost,
	active: Element,
): EntryTemplateActionTarget | null {
	// 真实 CM 的 `.cm-content` 自带 `contenteditable="true"`，必须先于
	// 普通 contenteditable 判定，才能区分内嵌编辑器与外部编辑器。
	const cmContent = findCmContent(active);
	if (cmContent) {
		const handle = resolveActiveEmbeddedHandle(view);
		if (handle && handleContainsElement(handle, cmContent)) {
			return { kind: 'embedded', handle };
		}
		return { kind: 'cm-editor', element: cmContent };
	}
	return classifyFocusedElement(active);
}

/** 每步执行前重新解析：焦点可编辑控件优先，否则回落活内嵌编辑器。 */
export function resolveEntryTemplateActionTarget(
	view: TaskViewHost,
): EntryTemplateActionTarget {
	const doc = resolveOwnerDocument(view);
	const active = doc?.activeElement ?? null;
	if (active) {
		const fromActive = classifyActiveElement(view, active);
		if (fromActive) {
			return fromActive;
		}
	}
	const handle = resolveActiveEmbeddedHandle(view);
	if (handle) {
		return { kind: 'embedded', handle };
	}
	return { kind: 'none' };
}

/** 外部入口（无任务视图）每步执行前重新解析：只看活动文档焦点控件。 */
export function resolveEntryTemplateActionTargetFromApp(
	app: App,
): EntryTemplateActionTarget {
	const doc = resolveDocumentForApp(app);
	const active = doc?.activeElement ?? null;
	if (!active) {
		return { kind: 'none' };
	}
	return classifyFocusedElement(active) ?? { kind: 'none' };
}

function safeFocus(element: HTMLElement): void {
	try {
		element.focus?.();
	} catch {
		/* ignore */
	}
}

function dispatchInputEvent(element: HTMLElement, text: string): void {
	try {
		const doc = element.ownerDocument ?? resolveGlobalDocument();
		const win = windowFromDocument(doc);
		const InputEventCtor =
			win?.InputEvent ??
			(typeof InputEvent === 'undefined' ? null : InputEvent);
		const EventCtor =
			win?.Event ?? (typeof Event === 'undefined' ? null : Event);
		const event: Event = InputEventCtor
			? new InputEventCtor('input', {
					bubbles: true,
					inputType: 'insertText',
					data: text,
				})
			: EventCtor
				? new EventCtor('input', { bubbles: true })
				: ({
						type: 'input',
						bubbles: true,
						inputType: 'insertText',
						data: text,
					} as unknown as Event);
		element.dispatchEvent?.(event);
	} catch {
		/* ignore */
	}
}

function clampSelectionIndex(value: number | null | undefined, max: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) {
		return max;
	}
	if (value < 0) {
		return 0;
	}
	if (value > max) {
		return max;
	}
	return Math.trunc(value);
}

function applyNativeValue(
	element: HTMLInputElement | HTMLTextAreaElement,
	nextValue: string,
): void {
	const proto = Object.getPrototypeOf(element) as
		| { value?: unknown }
		| null;
	const descriptor = proto
		? Object.getOwnPropertyDescriptor(proto, 'value')
		: undefined;
	if (descriptor?.set) {
		descriptor.set.call(element, nextValue);
	} else {
		element.value = nextValue;
	}
}

function insertTextIntoDomInput(
	element: HTMLInputElement | HTMLTextAreaElement,
	text: string,
): boolean {
	try {
		const doc = element.ownerDocument ?? resolveGlobalDocument();
		safeFocus(element);
		const beforeValue = element.value;
		const beforeStart = element.selectionStart;
		const beforeEnd = element.selectionEnd;
		let executed = false;
		// eslint-disable-next-line @typescript-eslint/no-deprecated -- 特性探测
		if (doc && typeof doc.execCommand === 'function') {
			try {
				// eslint-disable-next-line @typescript-eslint/no-deprecated -- 优先原生插入以保留撤销栈
				executed = doc.execCommand('insertText', false, text) === true;
			} catch {
				executed = false;
			}
		}
		if (
			executed &&
			(element.value !== beforeValue ||
				element.selectionStart !== beforeStart ||
				element.selectionEnd !== beforeEnd)
		) {
			return true;
		}

		const value = typeof element.value === 'string' ? element.value : '';
		const start = clampSelectionIndex(element.selectionStart, value.length);
		const rawEnd = clampSelectionIndex(element.selectionEnd, value.length);
		const end = Math.max(start, rawEnd);
		if (typeof element.setRangeText === 'function') {
			element.setRangeText(text, start, end, 'end');
		} else {
			applyNativeValue(
				element,
				`${value.slice(0, start)}${text}${value.slice(end)}`,
			);
		}
		if (typeof element.setSelectionRange === 'function') {
			const caret = start + text.length;
			element.setSelectionRange(caret, caret);
		}
		dispatchInputEvent(element, text);
		return true;
	} catch (error) {
		console.error(
			'[ioto-tasks-center] failed to insert text into DOM input',
			error,
		);
		return false;
	}
}

function insertTextIntoContentEditable(
	doc: Document | null,
	element: HTMLElement,
	text: string,
): boolean {
	try {
		safeFocus(element);
		const beforeText = element.textContent;
		let executed = false;
		// eslint-disable-next-line @typescript-eslint/no-deprecated -- 特性探测
		if (doc && typeof doc.execCommand === 'function') {
			try {
				// eslint-disable-next-line @typescript-eslint/no-deprecated -- 优先原生插入以保留撤销栈
				executed = doc.execCommand('insertText', false, text) === true;
			} catch {
				executed = false;
			}
		}
		if (executed && element.textContent !== beforeText) {
			return true;
		}

		if (
			!doc ||
			typeof doc.createRange !== 'function' ||
			typeof doc.createTextNode !== 'function'
		) {
			return false;
		}
		const range = doc.createRange();
		const win = windowFromDocument(doc);
		const selection =
			typeof win?.getSelection === 'function' ? win.getSelection() : null;
		let placed = false;
		if (selection && selection.rangeCount > 0) {
			const current = selection.getRangeAt(0);
			if (safeContains(element, current.commonAncestorContainer)) {
				range.setStart(current.startContainer, current.startOffset);
				range.setEnd(current.endContainer, current.endOffset);
				placed = true;
			}
		}
		if (!placed) {
			range.selectNodeContents(element);
			range.collapse(false);
		}
		range.deleteContents();
		const textNode = doc.createTextNode(text);
		range.insertNode(textNode);
		range.setStartAfter(textNode);
		range.collapse(true);
		if (selection) {
			selection.removeAllRanges?.();
			selection.addRange?.(range);
		}
		dispatchInputEvent(element, text);
		return true;
	} catch (error) {
		console.error(
			'[ioto-tasks-center] failed to insert text into contenteditable',
			error,
		);
		return false;
	}
}

function resolveActiveEditor(view: TaskViewHost | undefined): ActiveEditorLike | null {
	if (!view) {
		return null;
	}
	try {
		const workspace = view.app?.workspace as unknown as
			| { activeEditor?: ActiveEditorLike | null }
			| undefined;
		const active = workspace?.activeEditor;
		return active && typeof active === 'object' ? active : null;
	} catch {
		return null;
	}
}

function activeEditorMatchesTarget(
	active: ActiveEditorLike,
	targetEl: Element,
): boolean {
	try {
		const container = active.containerEl;
		if (container && safeContains(container, targetEl)) {
			return true;
		}
		const editorDom = active.editor?.cm?.dom;
		if (
			editorDom &&
			(editorDom === targetEl || safeContains(editorDom, targetEl))
		) {
			return true;
		}
	} catch {
		/* ignore */
	}
	return false;
}

function insertTextIntoExternalCm(
	view: TaskViewHost | undefined,
	cmContentEl: HTMLElement,
	text: string,
): boolean {
	try {
		const active = resolveActiveEditor(view);
		if (active && activeEditorMatchesTarget(active, cmContentEl)) {
			const replaceSelection = active.editor?.replaceSelection;
			if (typeof replaceSelection === 'function') {
				replaceSelection.call(active.editor, text);
				return true;
			}
		}
		const editorEl =
			(typeof cmContentEl.closest === 'function'
				? cmContentEl.closest('.cm-editor')
				: null) ?? cmContentEl;
		const editorView = EditorView.findFromDOM(editorEl as HTMLElement);
		if (!editorView) {
			return false;
		}
		const selection = editorView.state.selection.main;
		editorView.dispatch({
			changes: { from: selection.from, to: selection.to, insert: text },
			selection: { anchor: selection.from + text.length },
			scrollIntoView: true,
		});
		return true;
	} catch (error) {
		console.error(
			'[ioto-tasks-center] failed to insert text into CodeMirror editor',
			error,
		);
		return false;
	}
}

/** 向目标插入字面文本（不派发键盘事件）；失败或异常返回 `false`。 */
export function insertTextIntoActionTarget(
	target: EntryTemplateActionTarget,
	text: string,
	view?: TaskViewHost,
): boolean {
	switch (target.kind) {
		case 'embedded': {
			try {
				target.handle.insertText(text);
				return true;
			} catch (error) {
				console.error(
					'[ioto-tasks-center] failed to insert text into embedded editor',
					error,
				);
				return false;
			}
		}
		case 'dom-input':
			return insertTextIntoDomInput(target.element, text);
		case 'contenteditable': {
			const doc =
				target.element.ownerDocument ??
				(view ? resolveOwnerDocument(view) : resolveGlobalDocument());
			return insertTextIntoContentEditable(doc, target.element, text);
		}
		case 'cm-editor':
			return insertTextIntoExternalCm(view, target.element, text);
		case 'none':
		default:
			return false;
	}
}

function isSupportedForeignKey(spec: EntryTemplateKeySpec): boolean {
	if (spec.shift || spec.mod) {
		return false;
	}
	return FOREIGN_PRESSABLE_KEYS.has(spec.key);
}

function dispatchSyntheticDomKey(
	element: HTMLElement,
	spec: EntryTemplateKeySpec,
): boolean {
	if (!isSupportedForeignKey(spec)) {
		return false;
	}
	try {
		const doc = element.ownerDocument ?? resolveGlobalDocument();
		const win = windowFromDocument(doc);
		const KeyboardEventCtor =
			win?.KeyboardEvent ??
			(typeof KeyboardEvent === 'undefined' ? null : KeyboardEvent);
		if (!KeyboardEventCtor) {
			return false;
		}
		const event = new KeyboardEventCtor('keydown', {
			key: spec.key,
			code: spec.key,
			bubbles: true,
			cancelable: true,
		});
		element.dispatchEvent?.(event);
		return true;
	} catch (error) {
		console.error(
			'[ioto-tasks-center] failed to dispatch synthetic keyboard event',
			error,
		);
		return false;
	}
}

/** 向目标发送受限语义按键；不支持或未执行返回 `false`。 */
export async function pressKeyOnActionTarget(
	view: TaskViewHost | undefined,
	target: EntryTemplateActionTarget,
	spec: EntryTemplateKeySpec,
): Promise<boolean> {
	switch (target.kind) {
		case 'embedded': {
			try {
				return (await target.handle.pressKey(spec)) === true;
			} catch (error) {
				console.error(
					'[ioto-tasks-center] failed to press key in embedded editor',
					error,
				);
				return false;
			}
		}
		case 'dom-input':
		case 'contenteditable':
			return dispatchSyntheticDomKey(target.element, spec);
		case 'cm-editor':
			if (spec.key !== 'Enter' || spec.shift || spec.mod) {
				return false;
			}
			return insertTextIntoActionTarget(target, '\n', view);
		case 'none':
		default:
			return false;
	}
}
