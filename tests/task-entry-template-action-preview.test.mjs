import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });

const { buildEntryTemplateActionPreview } = await jiti.import(
	'../src/tasks-center/task-entry-template-action-preview.ts',
);

test('按正文出现顺序输出所有命令与动作步骤', () => {
	const content = [
		'- [ ] 任务',
		'{{command:ioto-settings:ioto-run-task}}',
		'{{input:待补充}}',
		'{{key:Enter}}',
		'{{wait:800}}',
		'{{hotkey:Alt+1}}',
	].join('\n');
	const preview = buildEntryTemplateActionPreview(content, { isMac: false });
	assert.deepEqual(
		preview.steps.map((step) => ({ kind: step.kind, value: step.value })),
		[
			{ kind: 'command', value: 'ioto-settings:ioto-run-task' },
			{ kind: 'input', value: '待补充' },
			{ kind: 'key', value: 'Enter' },
			{ kind: 'wait', value: '800' },
			{ kind: 'hotkey', value: 'Alt+1' },
		],
	);
	assert.deepEqual(preview.issues, []);
});

test('合法模板不产生 issue，转义占位符不计入步骤', () => {
	const content = '- [ ] 任务\n\\{{command:foo}}\n{{input:abc}}\n{{key:Tab}}';
	const preview = buildEntryTemplateActionPreview(content, { isMac: true });
	assert.equal(preview.steps.length, 2);
	assert.deepEqual(preview.issues, []);
});

test('空 command / 空 input 报告 empty', () => {
	const preview = buildEntryTemplateActionPreview(
		'{{command:}}\n{{input:   }}',
		{ isMac: false },
	);
	assert.equal(preview.steps.length, 2);
	assert.deepEqual(
		preview.issues.map((issue) => issue.reason),
		['empty', 'empty'],
	);
	assert.equal(preview.issues[0].raw, '{{command:}}');
});

test('非法按键与非法等待分别报告 invalidKey / invalidWait', () => {
	const preview = buildEntryTemplateActionPreview(
		'{{key:Alt+1}}\n{{wait:abc}}\n{{wait:0}}',
		{ isMac: false },
	);
	assert.deepEqual(
		preview.issues.map((issue) => issue.reason),
		['invalidKey', 'invalidWait', 'invalidWait'],
	);
});

test('快捷键校验使用平台口径', () => {
	const content = '{{hotkey:Mod+Enter}}\n{{hotkey:Alt+1}}';
	const nonMac = buildEntryTemplateActionPreview(content, { isMac: false });
	assert.deepEqual(nonMac.issues, []);
	const mac = buildEntryTemplateActionPreview(content, { isMac: true });
	assert.deepEqual(mac.issues, []);

	const invalid = buildEntryTemplateActionPreview('{{hotkey:Alt+}}', {
		isMac: false,
	});
	assert.deepEqual(
		invalid.issues.map((issue) => issue.reason),
		['invalidHotkey'],
	);
});

test('累计等待超过预算报告 waitBudgetExceeded 并继续累加', () => {
	const content = `${'{{wait:10000}}\n'.repeat(3)}{{wait:300}}`;
	const preview = buildEntryTemplateActionPreview(content, { isMac: false });
	assert.equal(preview.steps.length, 4);
	assert.deepEqual(
		preview.issues.map((issue) => ({ raw: issue.raw, reason: issue.reason })),
		[{ raw: '{{wait:300}}', reason: 'waitBudgetExceeded' }],
	);

	const withinBudget = buildEntryTemplateActionPreview(
		'{{wait:10000}}\n{{wait:10000}}\n{{wait:10000}}',
		{ isMac: false },
	);
	assert.deepEqual(withinBudget.issues, []);
});

test('单步超上限被解析器 clamp 后仍计入合法步骤', () => {
	const preview = buildEntryTemplateActionPreview('{{wait:15000}}', {
		isMac: false,
	});
	assert.equal(preview.steps.length, 1);
	assert.deepEqual(preview.issues, []);
});
