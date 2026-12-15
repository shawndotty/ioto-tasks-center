import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const {
	applyEntryTemplateCompletionEdit,
	getEntryTemplateCompletionItems,
	resolveEntryTemplateCompletionContext,
	resolveEntryTemplateCompletionKey,
} = await jiti.import(
	'../src/tasks-center/task-entry-template-completion.ts',
);

const sources = {
	commands: [
		{ id: 'ioto-settings:ioto-run-task', name: 'IOTO: Run task' },
		{ id: 'editor:insert-link', name: 'Insert link' },
	],
	hotkeys: [
		{
			spec: 'Alt+1',
			commandId: 'ioto-settings:ioto-run-task',
			commandName: 'IOTO: Run task',
		},
		{
			spec: 'Mod+Enter',
			commandId: 'editor:insert-link',
			commandName: 'Insert link',
		},
	],
	customVariables: ['topic', 'date', 'deliverable'],
	isMac: false,
};

function ctxAt(text, cursor = text.length) {
	const context = resolveEntryTemplateCompletionContext(text, cursor);
	assert.notEqual(context, null, `应解析出上下文: ${text}`);
	return context;
}

/* ------------------------- 上下文解析 ------------------------- */

test('resolveEntryTemplateCompletionContext：{{ 触发关键字/变量上下文', () => {
	const context = ctxAt('- [ ] 任务 {{');
	assert.equal(context.kind, 'keyword');
	assert.equal(context.query, '');
	assert.equal(context.rangeStart, 9);
	assert.equal(context.rangeEnd, 11);

	const filtered = ctxAt('- [ ] 任务 {{da');
	assert.equal(filtered.kind, 'keyword');
	assert.equal(filtered.query, 'da');
});

test('resolveEntryTemplateCompletionContext：识别值上下文关键字', () => {
	for (const keyword of ['command', 'hotkey', 'key', 'wait']) {
		const context = ctxAt(`{{${keyword}:`);
		assert.equal(context.kind, keyword);
		assert.equal(context.query, '');
	}
	const command = ctxAt('{{command:run');
	assert.equal(command.kind, 'command');
	assert.equal(command.query, 'run');
	const hotkey = ctxAt('{{HotKey: Alt');
	assert.equal(hotkey.kind, 'hotkey');
	assert.equal(hotkey.query, ' Alt');
});

test('resolveEntryTemplateCompletionContext：input / 未知关键字 / 转义 / 闭合均不触发', () => {
	assert.equal(resolveEntryTemplateCompletionContext('{{input:', 8), null);
	assert.equal(resolveEntryTemplateCompletionContext('{{foo:', 6), null);
	assert.equal(resolveEntryTemplateCompletionContext('\\{{', 3), null);
	assert.notEqual(resolveEntryTemplateCompletionContext('\\\\{{', 4), null);
	assert.equal(resolveEntryTemplateCompletionContext('{{date}}', 8), null);
	assert.equal(resolveEntryTemplateCompletionContext('没有占位符', 4), null);
});

test('resolveEntryTemplateCompletionContext：只分析光标所在行', () => {
	assert.equal(
		resolveEntryTemplateCompletionContext('{{command:a\n第二行', 13),
		null,
	);
	const secondLine = ctxAt('{{command:a\n{{key:', 18);
	assert.equal(secondLine.kind, 'key');
	assert.equal(secondLine.rangeStart, 12);
});

test('rangeEnd 覆盖同行已闭合的 }}', () => {
	const text = '- [ ] {{date}} tail';
	const context = ctxAt(text, 10);
	assert.equal(context.kind, 'keyword');
	assert.equal(context.query, 'da');
	assert.equal(context.rangeStart, 6);
	assert.equal(context.rangeEnd, 14);
});

/* ------------------------- 候选生成 ------------------------- */

test('关键字上下文：按前缀过滤关键字、内置变量与自定义变量（去重排除保留名）', () => {
	const context = ctxAt('{{');
	const items = getEntryTemplateCompletionItems(context, sources);
	const labels = items.map((item) => item.label);
	assert.ok(labels.includes('{{command:}}'));
	assert.ok(labels.includes('{{input:}}'));
	assert.ok(labels.includes('{{date}}'));
	assert.ok(labels.includes('{{deliverable}}'));
	assert.ok(labels.includes('{{topic}}'));
	assert.equal(labels.filter((label) => label === '{{date}}').length, 1);
	assert.equal(labels.filter((label) => label === '{{deliverable}}').length, 1);
	assert.equal(items.find((item) => item.label === '{{command:}}').cursorBack, 2);

	const daItems = getEntryTemplateCompletionItems(ctxAt('{{da'), sources);
	assert.deepEqual(
		daItems.map((item) => item.label),
		['{{date}}'],
	);
	const topicItems = getEntryTemplateCompletionItems(ctxAt('{{to'), sources);
	assert.deepEqual(
		topicItems.map((item) => item.label),
		['{{topic}}'],
	);
	assert.equal(topicItems[0].detailKey, 'settings.entryTemplates.syntax.variable.custom');
});

test('command 上下文：按名称与 ID 子串过滤并截断到 20 条', () => {
	const byId = getEntryTemplateCompletionItems(
		ctxAt('{{command:ioto-run'),
		sources,
	);
	assert.equal(byId.length, 1);
	assert.equal(byId[0].label, 'IOTO: Run task');
	assert.equal(byId[0].insertText, '{{command:ioto-settings:ioto-run-task}}');
	assert.equal(byId[0].detail, 'ioto-settings:ioto-run-task');

	const byName = getEntryTemplateCompletionItems(
		ctxAt('{{command:LINK'),
		sources,
	);
	assert.equal(byName[0].insertText, '{{command:editor:insert-link}}');

	const many = {
		commands: Array.from({ length: 30 }, (_, index) => ({
			id: `cmd:${index}`,
			name: `Command ${index}`,
		})),
		hotkeys: [],
	};
	const limited = getEntryTemplateCompletionItems(ctxAt('{{command:'), many);
	assert.equal(limited.length, 20);
});

test('hotkey 上下文：按快捷键、命令名、命令 ID 过滤并支持归一化签名匹配', () => {
	const all = getEntryTemplateCompletionItems(
		ctxAt('{{hotkey:'),
		sources,
	);
	assert.equal(all.length, 2);
	assert.equal(all[0].insertText, '{{hotkey:Alt+1}}');
	assert.equal(all[0].detail, 'IOTO: Run task (ioto-settings:ioto-run-task)');

	const bySpec = getEntryTemplateCompletionItems(
		ctxAt('{{hotkey:Alt'),
		sources,
	);
	assert.deepEqual(
		bySpec.map((item) => item.label),
		['Alt+1'],
	);

	const byCommand = getEntryTemplateCompletionItems(
		ctxAt('{{hotkey:insert'),
		sources,
	);
	assert.deepEqual(
		byCommand.map((item) => item.label),
		['Mod+Enter'],
	);

	const bySignature = getEntryTemplateCompletionItems(
		ctxAt('{{hotkey:Ctrl+Enter'),
		sources,
	);
	assert.deepEqual(
		bySignature.map((item) => item.label),
		['Mod+Enter'],
	);

	const empty = getEntryTemplateCompletionItems(
		ctxAt('{{hotkey:zzz'),
		sources,
	);
	assert.equal(empty.length, 0);
});

test('key 上下文：只返回白名单按键', () => {
	const items = getEntryTemplateCompletionItems(ctxAt('{{key:Ent'), sources);
	assert.deepEqual(
		items.map((item) => item.label),
		['Enter', 'Shift+Enter', 'Mod+Enter'],
	);
	assert.equal(items[0].insertText, '{{key:Enter}}');

	const tabItems = getEntryTemplateCompletionItems(ctxAt('{{key:tab'), sources);
	assert.deepEqual(
		tabItems.map((item) => item.insertText),
		['{{key:Tab}}', '{{key:Shift+Tab}}'],
	);

	const invalid = getEntryTemplateCompletionItems(ctxAt('{{key:Alt+1'), sources);
	assert.equal(invalid.length, 0);
});

test('wait 上下文：按预设前缀过滤', () => {
	const all = getEntryTemplateCompletionItems(ctxAt('{{wait:'), sources);
	assert.deepEqual(
		all.map((item) => item.insertText),
		['{{wait:300}}', '{{wait:500}}', '{{wait:800}}', '{{wait:1000}}'],
	);
	const filtered = getEntryTemplateCompletionItems(
		ctxAt('{{wait:1'),
		sources,
	);
	assert.deepEqual(
		filtered.map((item) => item.label),
		['1000'],
	);
	assert.equal(
		filtered[0].detailKey,
		'settings.entryTemplates.syntax.completion.waitMax',
	);
});

/* ------------------------- 替换与按键 ------------------------- */

test('applyEntryTemplateCompletionEdit：整段替换并回退光标（未闭合）', () => {
	const text = '- [ ] 任务\n{{da';
	const context = ctxAt(text);
	const item = getEntryTemplateCompletionItems(context, sources)[0];
	const edit = applyEntryTemplateCompletionEdit(text, context, item);
	assert.equal(edit.text, '- [ ] 任务\n{{date}}');
	assert.equal(edit.cursor, edit.text.length);
});

test('applyEntryTemplateCompletionEdit：闭合 }} 不重复且关键字骨架光标回退 2', () => {
	const text = '{{ke}} tail';
	const context = ctxAt(text, 4);
	assert.equal(context.kind, 'keyword');
	const skeleton = getEntryTemplateCompletionItems(context, sources).find(
		(item) => item.kind === 'keyword' && item.label === '{{key:}}',
	);
	assert.ok(skeleton);
	const edit = applyEntryTemplateCompletionEdit(text, context, skeleton);
	assert.equal(edit.text, '{{key:}} tail');
	assert.equal(edit.cursor, '{{key:'.length);
});

test('resolveEntryTemplateCompletionKey：浮层关闭时不拦截任何按键', () => {
	for (const key of ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape']) {
		assert.equal(resolveEntryTemplateCompletionKey(key, { open: false, hasItems: true }), null);
	}
});

test('resolveEntryTemplateCompletionKey：打开状态导航、接受、关闭与空态', () => {
	const openWithItems = { open: true, hasItems: true };
	assert.equal(resolveEntryTemplateCompletionKey('ArrowDown', openWithItems), 'next');
	assert.equal(resolveEntryTemplateCompletionKey('ArrowUp', openWithItems), 'prev');
	assert.equal(resolveEntryTemplateCompletionKey('Enter', openWithItems), 'accept');
	assert.equal(resolveEntryTemplateCompletionKey('Tab', openWithItems), 'accept');
	assert.equal(resolveEntryTemplateCompletionKey('Escape', openWithItems), 'close');
	assert.equal(resolveEntryTemplateCompletionKey('a', openWithItems), null);

	const openEmpty = { open: true, hasItems: false };
	assert.equal(resolveEntryTemplateCompletionKey('Escape', openEmpty), 'close');
	assert.equal(resolveEntryTemplateCompletionKey('Enter', openEmpty), null);
	assert.equal(resolveEntryTemplateCompletionKey('ArrowDown', openEmpty), null);
});
