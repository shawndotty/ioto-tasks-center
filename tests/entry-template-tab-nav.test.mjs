import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });

const {
	ENTRY_TEMPLATE_SYNTAX_TABS,
	resolveEntryTemplateTabKey,
} = await jiti.import('../src/tasks-center/entry-template-tab-nav.ts');

test('ENTRY_TEMPLATE_SYNTAX_TABS：顺序为 preview → quickref', () => {
	assert.deepEqual([...ENTRY_TEMPLATE_SYNTAX_TABS], ['preview', 'quickref']);
});

test('ArrowRight / ArrowLeft：循环切换', () => {
	assert.equal(resolveEntryTemplateTabKey('ArrowRight', 0), 1);
	assert.equal(resolveEntryTemplateTabKey('ArrowRight', 1), 0);
	assert.equal(resolveEntryTemplateTabKey('ArrowLeft', 0), 1);
	assert.equal(resolveEntryTemplateTabKey('ArrowLeft', 1), 0);
});

test('Home / End：定位到首尾 Tab', () => {
	assert.equal(resolveEntryTemplateTabKey('Home', 1), 0);
	assert.equal(resolveEntryTemplateTabKey('End', 0), 1);
});

test('其它按键返回 null', () => {
	for (const key of ['Tab', 'Enter', 'ArrowUp', 'ArrowDown', 'Escape', 'a']) {
		assert.equal(resolveEntryTemplateTabKey(key, 0), null, key);
	}
});
