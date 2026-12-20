import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// task-view-editor-handlers.ts 顶层 import obsidian（Notice / setIcon），故配桩。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const {
	MOD_ENTER_LINK_TOKEN_TYPES,
	resolveModEnterEditAction,
	handleCardEditorModEnter,
} = await jiti.import('../src/views/ioto-task/task-view-editor-handlers.ts');

function createFakeEditorView(initialText = 'abc', from = 1, to = from) {
	let text = initialText;
	let selection = { from, to };
	const dispatches = [];
	return {
		dispatches,
		get text() {
			return text;
		},
		get selection() {
			return selection;
		},
		state: {
			get doc() {
				return { toString: () => text };
			},
			get selection() {
				return { main: { from: selection.from, to: selection.to } };
			},
		},
		dispatch(spec) {
			dispatches.push(spec);
			if (spec.changes) {
				const change = spec.changes;
				text =
					text.slice(0, change.from) +
					change.insert +
					text.slice(change.to);
			}
			if (spec.selection) {
				const anchor = spec.selection.anchor;
				selection = { from: anchor, to: anchor };
			}
		},
	};
}

function createHandle({
	token = null,
	cm = null,
	triggerResult = true,
} = {}) {
	const calls = { tokenReads: 0, cmReads: 0, triggers: [] };
	const handle = {
		getClickableTokenAtCursor: () => {
			calls.tokenReads += 1;
			return token;
		},
		triggerClickableToken: (value) => {
			calls.triggers.push(value);
			return triggerResult;
		},
		getEditorView: () => {
			calls.cmReads += 1;
			return cm;
		},
	};
	return { handle, calls };
}

function createView(editingKind, handle) {
	return { editingKind, editingHandle: handle };
}

test('resolveModEnterEditAction：链接类 token → open-link', () => {
	assert.deepEqual(MOD_ENTER_LINK_TOKEN_TYPES, [
		'internal-link',
		'external-link',
		'external-ref-link',
	]);
	for (const type of MOD_ENTER_LINK_TOKEN_TYPES) {
		assert.equal(resolveModEnterEditAction(type), 'open-link');
	}
});

test('resolveModEnterEditAction：tag / 空值 / 未知类型 → soft-break', () => {
	for (const type of ['tag', null, undefined, '', 'unknown-type']) {
		assert.equal(resolveModEnterEditAction(type), 'soft-break');
	}
});

test('handleCardEditorModEnter：非卡片编辑态或无 handle → false 且不触发任何动作', () => {
	for (const kind of [null, 'continuation', 'section', 'section-title']) {
		const { handle, calls } = createHandle({
			token: { type: 'internal-link', from: 0, to: 4 },
			cm: createFakeEditorView(),
		});
		assert.equal(handleCardEditorModEnter(createView(kind, handle)), false);
		assert.equal(calls.tokenReads, 0);
		assert.equal(calls.cmReads, 0);
		assert.deepEqual(calls.triggers, []);
	}

	const { calls } = createHandle();
	assert.equal(handleCardEditorModEnter(createView('card', null)), false);
	assert.equal(calls.tokenReads, 0);
});

test('handleCardEditorModEnter：链接 token → 触发打开一次并消费事件，不插 <br>', () => {
	for (const type of MOD_ENTER_LINK_TOKEN_TYPES) {
		const token = { type, from: 0, to: 4 };
		const cm = createFakeEditorView();
		const { handle, calls } = createHandle({ token, cm });
		assert.equal(
			handleCardEditorModEnter(createView('card', handle)),
			true,
		);
		assert.deepEqual(calls.triggers, [token]);
		assert.equal(calls.cmReads, 0);
		assert.deepEqual(cm.dispatches, []);
	}
});

test('handleCardEditorModEnter：非链接 token（tag）→ 经 EditorView 插入 <br>，不触发打开', () => {
	const token = { type: 'tag', from: 0, to: 4 };
	const cm = createFakeEditorView('abc', 1, 1);
	const { handle, calls } = createHandle({ token, cm });
	assert.equal(handleCardEditorModEnter(createView('card', handle)), true);
	assert.deepEqual(calls.triggers, []);
	assert.equal(calls.cmReads, 1);
	assert.equal(cm.dispatches.length, 1);
	assert.deepEqual(cm.dispatches[0], {
		changes: { from: 1, to: 1, insert: '<br>' },
		selection: { anchor: 5 },
	});
	assert.equal(cm.text, 'a<br>bc');
	assert.deepEqual(cm.selection, { from: 5, to: 5 });
});

test('handleCardEditorModEnter：光标处无 token → 插入 <br>，不触发打开', () => {
	const cm = createFakeEditorView('abc', 3, 3);
	const { handle, calls } = createHandle({ token: null, cm });
	assert.equal(handleCardEditorModEnter(createView('card', handle)), true);
	assert.deepEqual(calls.triggers, []);
	assert.equal(cm.text, 'abc<br>');
	assert.deepEqual(cm.selection, { from: 7, to: 7 });
});

test('handleCardEditorModEnter：取不到 EditorView → false，不插 <br> 也不触发打开', () => {
	const token = { type: 'tag', from: 0, to: 4 };
	const { handle, calls } = createHandle({ token, cm: null });
	assert.equal(handleCardEditorModEnter(createView('card', handle)), false);
	assert.deepEqual(calls.triggers, []);
	assert.equal(calls.cmReads, 1);
});
