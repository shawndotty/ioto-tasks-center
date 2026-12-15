import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });

const {
	insertTextIntoActionTarget,
	pressKeyOnActionTarget,
	resolveEntryTemplateActionTarget,
} = await jiti.import(
	'../src/views/ioto-task/task-entry-template-input.ts',
);

function makeHandle(overrides = {}) {
	const calls = [];
	const handle = {
		calls,
		containsElement() {
			return false;
		},
		insertText(text) {
			calls.push(['insertText', text]);
		},
		async pressKey(spec) {
			calls.push(['pressKey', spec]);
			return true;
		},
		...overrides,
	};
	return handle;
}

function makeView(options = {}) {
	const contentEl = options.contentEl ?? {
		ownerDocument: { activeElement: null },
	};
	return {
		contentEl,
		app: { workspace: {} },
		editingLine: options.editingLine ?? null,
		editingHandle: options.editingHandle ?? null,
		continuationLine: options.continuationLine ?? null,
		continuationHandle: options.continuationHandle ?? null,
		sectionEditLine: options.sectionEditLine ?? null,
		sectionEditHandle: options.sectionEditHandle ?? null,
		sectionTitleEditLine: options.sectionTitleEditLine ?? null,
	};
}

function withActiveElement(activeElement) {
	return { ownerDocument: { activeElement } };
}

function makeFakeElement(tagName, extra = {}) {
	return {
		tagName,
		disabled: false,
		readOnly: false,
		getAttribute() {
			return null;
		},
		closest() {
			return null;
		},
		classList: { contains: () => false },
		contains: () => false,
		focus() {},
		dispatchEvent() {
			return true;
		},
		...extra,
	};
}

/* ------------------------- 目标解析优先级 ------------------------- */

test('目标解析：焦点在活内嵌 .cm-content → embedded', () => {
	const handle = makeHandle();
	const active = makeFakeElement('DIV', {
		closest(selector) {
			return selector === '.cm-content' ? active : null;
		},
		getAttribute(name) {
			return name === 'contenteditable' ? 'true' : null;
		},
		isContentEditable: true,
	});
	const view = makeView({
		contentEl: withActiveElement(active),
		editingLine: 0,
		editingHandle: handle,
	});
	handle.containsElement = (el) => el === active;

	const target = resolveEntryTemplateActionTarget(view);

	assert.equal(target.kind, 'embedded');
	assert.equal(target.handle, handle);
});

test('目标解析：.cm-content 不属于内嵌 handle → 外部 cm-editor（优先于 contenteditable）', () => {
	const handle = makeHandle();
	const active = makeFakeElement('DIV', {
		closest(selector) {
			return selector === '.cm-content' ? active : null;
		},
		getAttribute(name) {
			return name === 'contenteditable' ? 'true' : null;
		},
		isContentEditable: true,
	});
	handle.containsElement = () => false;
	const view = makeView({
		contentEl: withActiveElement(active),
		editingLine: 0,
		editingHandle: handle,
	});

	const target = resolveEntryTemplateActionTarget(view);

	assert.equal(target.kind, 'cm-editor');
	assert.equal(target.element, active);
});

test('目标解析：焦点在 <input> / <textarea> → dom-input 且优先于活内嵌编辑器', () => {
	const handle = makeHandle();
	const input = makeFakeElement('INPUT');
	const textarea = makeFakeElement('TEXTAREA');
	const view = makeView({
		editingLine: 0,
		editingHandle: handle,
	});

	view.contentEl = withActiveElement(input);
	const inputTarget = resolveEntryTemplateActionTarget(view);
	assert.equal(inputTarget.kind, 'dom-input');
	assert.equal(inputTarget.element, input);

	view.contentEl = withActiveElement(textarea);
	const textareaTarget = resolveEntryTemplateActionTarget(view);
	assert.equal(textareaTarget.kind, 'dom-input');
	assert.equal(textareaTarget.element, textarea);
});

test('目标解析：disabled / readOnly 的输入框回退活内嵌编辑器', () => {
	const handle = makeHandle();
	const disabled = makeFakeElement('INPUT', { disabled: true });
	const readOnly = makeFakeElement('TEXTAREA', { readOnly: true });
	const view = makeView({
		contentEl: withActiveElement(disabled),
		editingLine: 1,
		editingHandle: handle,
	});

	const disabledTarget = resolveEntryTemplateActionTarget(view);
	assert.equal(disabledTarget.kind, 'embedded');
	assert.equal(disabledTarget.handle, handle);

	view.contentEl = withActiveElement(readOnly);
	const readOnlyTarget = resolveEntryTemplateActionTarget(view);
	assert.equal(readOnlyTarget.kind, 'embedded');
});

test('目标解析：焦点在 contenteditable → contenteditable', () => {
	const editable = makeFakeElement('DIV', {
		getAttribute(name) {
			return name === 'contenteditable' ? 'true' : null;
		},
	});
	const view = makeView({
		contentEl: withActiveElement(editable),
		editingLine: 0,
		editingHandle: makeHandle(),
	});

	const target = resolveEntryTemplateActionTarget(view);
	assert.equal(target.kind, 'contenteditable');
	assert.equal(target.element, editable);
});

test('目标解析：焦点不可编辑（body）→ 回落活内嵌编辑器', () => {
	const handle = makeHandle();
	const body = makeFakeElement('BODY');
	const view = makeView({
		contentEl: withActiveElement(body),
		editingLine: 0,
		editingHandle: handle,
	});

	const target = resolveEntryTemplateActionTarget(view);
	assert.equal(target.kind, 'embedded');
	assert.equal(target.handle, handle);
});

test('目标解析：续写区 / Section 编辑器可作为无焦点回落目标', () => {
	const continuationHandle = makeHandle();
	const continuationView = makeView({
		continuationLine: 3,
		continuationHandle,
	});
	const continuationTarget =
		resolveEntryTemplateActionTarget(continuationView);
	assert.equal(continuationTarget.kind, 'embedded');
	assert.equal(continuationTarget.handle, continuationHandle);

	const sectionHandle = makeHandle();
	const sectionView = makeView({
		sectionEditLine: 0,
		sectionEditHandle: sectionHandle,
	});
	const sectionTarget = resolveEntryTemplateActionTarget(sectionView);
	assert.equal(sectionTarget.kind, 'embedded');
	assert.equal(sectionTarget.handle, sectionHandle);
});

test('目标解析：section-title 或无活编辑器 → none', () => {
	const titleView = makeView({
		sectionTitleEditLine: 0,
		sectionEditHandle: makeHandle(),
	});
	assert.equal(resolveEntryTemplateActionTarget(titleView).kind, 'none');

	const emptyView = makeView();
	assert.equal(resolveEntryTemplateActionTarget(emptyView).kind, 'none');
});

/* ------------------------- DOM 输入插入 ------------------------- */

function makeInputElement(initialValue, doc, extra = {}) {
	const events = [];
	const element = {
		tagName: 'INPUT',
		ownerDocument: doc,
		disabled: false,
		readOnly: false,
		value: initialValue,
		selectionStart: initialValue.length,
		selectionEnd: initialValue.length,
		rangeTextCalls: 0,
		focus() {},
		setRangeText(text, start, end) {
			this.rangeTextCalls += 1;
			this.value = `${this.value.slice(0, start)}${text}${this.value.slice(end)}`;
			const caret = start + text.length;
			this.selectionStart = caret;
			this.selectionEnd = caret;
		},
		setSelectionRange(start, end) {
			this.selectionStart = start;
			this.selectionEnd = end;
		},
		dispatchEvent(event) {
			events.push(event);
			return true;
		},
		...extra,
	};
	return { element, events };
}

test('DOM 输入插入：execCommand 不可用 → setRangeText + input 事件回退', () => {
	const { element, events } = makeInputElement('abcd', {
		activeElement: null,
	});
	element.selectionStart = 2;
	element.selectionEnd = 3;

	const ok = insertTextIntoActionTarget(
		{ kind: 'dom-input', element },
		'X',
	);

	assert.equal(ok, true);
	assert.equal(element.value, 'abXd');
	assert.equal(element.rangeTextCalls, 1);
	assert.equal(element.selectionStart, 3);
	assert.equal(element.selectionEnd, 3);
	assert.equal(events.length, 1);
	assert.equal(events[0].type, 'input');
});

test('DOM 输入插入：execCommand 成功且生效 → 不再走回退、不重复派发 input', () => {
	const events = [];
	const { element } = makeInputElement('abcd', {
		activeElement: null,
		execCommand(command, _ui, text) {
			if (command !== 'insertText') {
				return false;
			}
			element.value =
				element.value.slice(0, 2) + text + element.value.slice(3);
			element.selectionStart = 2 + text.length;
			element.selectionEnd = 2 + text.length;
			return true;
		},
	});
	element.selectionStart = 2;
	element.selectionEnd = 3;
	element.dispatchEvent = (event) => {
		events.push(event);
		return true;
	};

	const ok = insertTextIntoActionTarget(
		{ kind: 'dom-input', element },
		'X',
	);

	assert.equal(ok, true);
	assert.equal(element.value, 'abXd');
	assert.equal(element.rangeTextCalls, 0);
	assert.equal(events.length, 0);
});

test('DOM 输入插入：execCommand 返回 true 但内容未变化 → 仍走回退', () => {
	const { element, events } = makeInputElement('ab', {
		activeElement: null,
		execCommand() {
			return true;
		},
	});
	element.selectionStart = 1;
	element.selectionEnd = 1;

	const ok = insertTextIntoActionTarget(
		{ kind: 'dom-input', element },
		'X',
	);

	assert.equal(ok, true);
	assert.equal(element.value, 'aXb');
	assert.equal(events.length, 1);
});

/* ------------------------- 外部目标按键白名单 ------------------------- */

function makeKeyDoc() {
	class FakeKeyboardEvent {
		constructor(type, init) {
			this.type = type;
			Object.assign(this, init);
		}
	}
	return {
		activeElement: null,
		defaultView: { KeyboardEvent: FakeKeyboardEvent, Event },
	};
}

function makeKeyElement(tagName, doc) {
	const events = [];
	const element = {
		tagName,
		ownerDocument: doc,
		disabled: false,
		readOnly: false,
		dispatchEvent(event) {
			events.push(event);
			return true;
		},
	};
	return { element, events };
}

test('DOM 目标按键：仅 Enter/Escape/方向键且不带修饰键被派发为合成 keydown', async () => {
	const doc = makeKeyDoc();
	const { element, events } = makeKeyElement('INPUT', doc);
	const view = makeView({ contentEl: withActiveElement(element) });
	const target = { kind: 'dom-input', element };

	const enter = await pressKeyOnActionTarget(view, target, {
		key: 'Enter',
		shift: false,
		mod: false,
	});
	assert.equal(enter, true);
	assert.equal(events.length, 1);
	assert.equal(events[0].type, 'keydown');
	assert.equal(events[0].key, 'Enter');
	assert.equal(events[0].code, 'Enter');
	assert.equal(events[0].bubbles, true);
	assert.equal(events[0].cancelable, true);

	for (const key of ['Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
		const accepted = await pressKeyOnActionTarget(view, target, {
			key,
			shift: false,
			mod: false,
		});
		assert.equal(accepted, true, key);
	}
	assert.equal(events.length, 6);

	for (const spec of [
		{ key: 'Tab', shift: false, mod: false },
		{ key: 'Backspace', shift: false, mod: false },
		{ key: 'Enter', shift: true, mod: false },
		{ key: 'Enter', shift: false, mod: true },
	]) {
		const before = events.length;
		const accepted = await pressKeyOnActionTarget(view, target, spec);
		assert.equal(accepted, false, spec.key);
		assert.equal(events.length, before);
	}
});

test('DOM 目标按键：contenteditable 同样走受限合成事件', async () => {
	const doc = makeKeyDoc();
	const { element, events } = makeKeyElement('DIV', doc);
	const view = makeView({ contentEl: withActiveElement(element) });
	const accepted = await pressKeyOnActionTarget(
		view,
		{ kind: 'contenteditable', element },
		{ key: 'Escape', shift: false, mod: false },
	);
	assert.equal(accepted, true);
	assert.equal(events.length, 1);
	assert.equal(events[0].key, 'Escape');
});

test('目标按键：embedded 交给 handle.pressKey；none 返回 false', async () => {
	const handle = makeHandle();
	const view = makeView({
		editingLine: 0,
		editingHandle: handle,
	});
	const spec = { key: 'Tab', shift: true, mod: false };

	assert.equal(
		await pressKeyOnActionTarget(
			view,
			{ kind: 'embedded', handle },
			spec,
		),
		true,
	);
	assert.deepEqual(handle.calls, [['pressKey', spec]]);

	assert.equal(
		await pressKeyOnActionTarget(view, { kind: 'none' }, spec),
		false,
	);
});
