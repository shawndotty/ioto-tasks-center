import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// task-entry-template 顶层 import { moment } from 'obsidian'，故配桩。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const {
	ENTRY_TEMPLATE_COMMAND_KEYWORDS,
	ENTRY_TEMPLATE_WAIT_STEP_MAX_MS,
	isEntryTemplateCommandVariableName,
	matchHotkeyBindings,
	normalizeHotkeySpec,
	parseEntryTemplateCommands,
	parseEntryTemplateKeySpec,
	parseEntryTemplateWaitMs,
} = await jiti.import(
	'../src/tasks-center/task-entry-template-command.ts',
);
const {
	extractEntryTemplateVariables,
	isEntryTemplateValid,
	renderEntryTemplate,
} = await jiti.import('../src/tasks-center/task-entry-template.ts');

const ctx = (overrides = {}) => ({
	now: new Date(2026, 9, 6, 8, 5),
	project: '',
	subject: '',
	...overrides,
});

/* ------------------------- 解析与剥离 ------------------------- */

test('parseEntryTemplateCommands：抽取 command 并完整移除', () => {
	const result = parseEntryTemplateCommands(
		'- [ ] 任务\n{{command:ioto-settings:ioto-run-task}}',
	);
	assert.deepEqual(result.commands, [
		{
			kind: 'command',
			value: 'ioto-settings:ioto-run-task',
			raw: '{{command:ioto-settings:ioto-run-task}}',
		},
	]);
	assert.equal(result.cleanedContent, '- [ ] 任务');
});

test('parseEntryTemplateCommands：hotkey + 关键字大小写 + 值 trim', () => {
	const result = parseEntryTemplateCommands(
		'- [ ] 任务\n{{HotKey: Alt+1 }}',
	);
	assert.deepEqual(result.commands, [
		{ kind: 'hotkey', value: 'Alt+1', raw: '{{HotKey: Alt+1 }}' },
	]);
	assert.equal(result.cleanedContent, '- [ ] 任务');
});

test('parseEntryTemplateCommands：多个占位符按出现顺序收集', () => {
	const result = parseEntryTemplateCommands(
		'- [ ] 任务 {{command:a}} 尾\n{{hotkey:Alt+1}}\n{{command:b}}',
	);
	assert.deepEqual(
		result.commands.map((token) => [token.kind, token.value]),
		[
			['command', 'a'],
			['hotkey', 'Alt+1'],
			['command', 'b'],
		],
	);
	assert.equal(result.cleanedContent, '- [ ] 任务  尾');
});

test('parseEntryTemplateCommands：行内占位符剥离并清理行尾空白', () => {
	const result = parseEntryTemplateCommands('- [ ] 写报告 {{command:a}}   ');
	assert.equal(result.cleanedContent, '- [ ] 写报告');
	assert.equal(result.commands.length, 1);
});

test('parseEntryTemplateCommands：独立成行占位符整行连同换行移除，不留空行', () => {
	const result = parseEntryTemplateCommands(
		'- [ ] 第一行\n{{hotkey:Alt+1}}\n- [ ] 第二行',
	);
	assert.equal(result.cleanedContent, '- [ ] 第一行\n- [ ] 第二行');
	assert.equal(result.commands.length, 1);
});

test('parseEntryTemplateCommands：CRLF 行尾同样整行移除', () => {
	const result = parseEntryTemplateCommands(
		'- [ ] 第一行\r\n{{command:a}}\r\n- [ ] 第二行\r\n',
	);
	assert.equal(result.cleanedContent, '- [ ] 第一行\r\n- [ ] 第二行\r\n');
});

test('parseEntryTemplateCommands：转义 \\{{...}} 不收集、不剥离', () => {
	const result = parseEntryTemplateCommands(
		'- [ ] 任务 \\{{command:ioto-settings:ioto-run-task}}',
	);
	assert.deepEqual(result.commands, []);
	assert.equal(
		result.cleanedContent,
		'- [ ] 任务 \\{{command:ioto-settings:ioto-run-task}}',
	);
	assert.equal(
		renderEntryTemplate(result.cleanedContent, {}, ctx()),
		'- [ ] 任务 {{command:ioto-settings:ioto-run-task}}',
	);
});

test('parseEntryTemplateCommands：空值占位符仍收集为 token', () => {
	const emptyColon = parseEntryTemplateCommands('- [ ] 任务\n{{command:}}');
	assert.deepEqual(emptyColon.commands, [
		{ kind: 'command', value: '', raw: '{{command:}}' },
	]);
	assert.equal(emptyColon.cleanedContent, '- [ ] 任务');

	const noColon = parseEntryTemplateCommands('- [ ] 任务 {{hotkey}}');
	assert.deepEqual(noColon.commands, [
		{ kind: 'hotkey', value: '', raw: '{{hotkey}}' },
	]);
	assert.equal(noColon.cleanedContent, '- [ ] 任务');
});

test('parseEntryTemplateCommands：其它 {{...}} 不受影响', () => {
	const content = '- [ ] {{甲}} {{date}} {{commandx:a}} {{甲:默认}}';
	const result = parseEntryTemplateCommands(content);
	assert.deepEqual(result.commands, []);
	assert.equal(result.cleanedContent, content);
});

test('parseEntryTemplateCommands：cleanedContent 除占位符外逐字保留', () => {
	const result = parseEntryTemplateCommands(
		'  - [ ] 保留  空格\n  续行 {{command:x}} 尾巴\n\n- [ ] 结束',
	);
	assert.equal(
		result.cleanedContent,
		'  - [ ] 保留  空格\n  续行  尾巴\n\n- [ ] 结束',
	);
});

test('parseEntryTemplateCommands：关键字常量导出', () => {
	assert.deepEqual([...ENTRY_TEMPLATE_COMMAND_KEYWORDS], [
		'command',
		'hotkey',
		'input',
		'key',
		'wait',
	]);
});

test('parseEntryTemplateCommands：抽取 input / key / wait 并完整移除', () => {
	const result = parseEntryTemplateCommands(
		'- [ ] 任务 {{input:待补充}} 尾\n{{key:Enter}}\n{{wait:300}}',
	);
	assert.deepEqual(result.commands, [
		{ kind: 'input', value: '待补充', raw: '{{input:待补充}}' },
		{ kind: 'key', value: 'Enter', raw: '{{key:Enter}}' },
		{ kind: 'wait', value: '300', raw: '{{wait:300}}' },
	]);
	assert.equal(result.cleanedContent, '- [ ] 任务  尾');
});

test('parseEntryTemplateCommands：五关键字混排按正文出现顺序收集', () => {
	const result = parseEntryTemplateCommands(
		'- [ ] 任务\n{{command:cmd.a}}\n{{Input: 文本 }} {{key:Shift+Enter}}\n{{wait:600}}\n{{hotkey:Alt+1}}',
	);
	assert.deepEqual(
		result.commands.map((token) => [token.kind, token.value]),
		[
			['command', 'cmd.a'],
			['input', '文本'],
			['key', 'Shift+Enter'],
			['wait', '600'],
			['hotkey', 'Alt+1'],
		],
	);
	assert.equal(result.cleanedContent, '- [ ] 任务');
});

test('parseEntryTemplateCommands：input 值可含冒号完整保留', () => {
	const result = parseEntryTemplateCommands(
		'- [ ] 任务 {{input:https://example.com/a:b}}',
	);
	assert.deepEqual(result.commands, [
		{
			kind: 'input',
			value: 'https://example.com/a:b',
			raw: '{{input:https://example.com/a:b}}',
		},
	]);
	assert.equal(result.cleanedContent, '- [ ] 任务');
});

test('parseEntryTemplateCommands：独立行的新动作占位符整行移除', () => {
	const result = parseEntryTemplateCommands(
		'- [ ] 第一行\n{{input:abc}}\n{{key:Enter}}\n{{wait:100}}\n- [ ] 第二行',
	);
	assert.equal(result.cleanedContent, '- [ ] 第一行\n- [ ] 第二行');
	assert.equal(result.commands.length, 3);
});

test('parseEntryTemplateCommands：转义的新动作占位符不收集、不剥离', () => {
	const result = parseEntryTemplateCommands(
		'- [ ] 任务 \\{{input:abc}} \\{{key:Enter}} \\{{wait:300}}',
	);
	assert.deepEqual(result.commands, []);
	assert.equal(result.cleanedContent, '- [ ] 任务 \\{{input:abc}} \\{{key:Enter}} \\{{wait:300}}');
	assert.equal(
		renderEntryTemplate(result.cleanedContent, {}, ctx()),
		'- [ ] 任务 {{input:abc}} {{key:Enter}} {{wait:300}}',
	);
});

test('parseEntryTemplateCommands：新关键字空值 token 仍收集', () => {
	const result = parseEntryTemplateCommands(
		'- [ ] 任务\n{{input:}}\n{{key:}}\n{{wait:}}',
	);
	assert.deepEqual(result.commands, [
		{ kind: 'input', value: '', raw: '{{input:}}' },
		{ kind: 'key', value: '', raw: '{{key:}}' },
		{ kind: 'wait', value: '', raw: '{{wait:}}' },
	]);
	assert.equal(result.cleanedContent, '- [ ] 任务');
});

/* ------------------------- 变量引擎联动 ------------------------- */

test('isEntryTemplateCommandVariableName：命中 command/hotkey 及大小写变体', () => {
	assert.equal(isEntryTemplateCommandVariableName('command'), true);
	assert.equal(isEntryTemplateCommandVariableName(' HotKey '), true);
	assert.equal(isEntryTemplateCommandVariableName('COMMAND'), true);
	assert.equal(isEntryTemplateCommandVariableName('input'), true);
	assert.equal(isEntryTemplateCommandVariableName('KEY'), true);
	assert.equal(isEntryTemplateCommandVariableName('Wait'), true);
	assert.equal(isEntryTemplateCommandVariableName('commandx'), false);
	assert.equal(isEntryTemplateCommandVariableName('inputx'), false);
});

test('extractEntryTemplateVariables：排除 command / hotkey 保留前缀', () => {
	assert.deepEqual(
		extractEntryTemplateVariables(
			'{{command:a}} {{hotkey:Alt+1}} {{HOTKEY:b}} {{commandx:c}}',
		),
		[{ name: 'commandx', defaultValue: 'c' }],
	);
});

test('extractEntryTemplateVariables：排除 input / key / wait 保留关键字', () => {
	assert.deepEqual(
		extractEntryTemplateVariables(
			'{{input:x}} {{key:Enter}} {{wait:100}} {{INPUT:y}} {{keyx:z}}',
		),
		[{ name: 'keyx', defaultValue: 'z' }],
	);
});

test('混合模板：新动作占位符剥离后正常抽取提示变量并渲染', () => {
	const template =
		'- [ ] 给 {{谁}} 写报告 {{cursor}}\n{{input:【待补充】}}\n{{key:Enter}}\n{{wait:100}}\n{{command:a}}';
	const { cleanedContent, commands } = parseEntryTemplateCommands(template);
	assert.equal(commands.length, 4);
	assert.deepEqual(extractEntryTemplateVariables(cleanedContent), [
		{ name: '谁', defaultValue: null },
	]);
	assert.equal(
		renderEntryTemplate(cleanedContent, { 谁: '小明' }, ctx()),
		'- [ ] 给 小明 写报告 %%Cursor%%',
	);
});

test('isEntryTemplateValid：任务行 + 独立行新动作占位符判合法', () => {
	assert.equal(
		isEntryTemplateValid({
			id: 't',
			name: 't',
			content: '- [ ]\n{{input:待补充}}\n{{key:Enter}}\n{{wait:100}}',
			projects: [],
		}),
		true,
	);
});

test('isEntryTemplateValid：纯新动作占位符且无任务行仍非法', () => {
	assert.equal(
		isEntryTemplateValid({
			id: 't',
			name: 't',
			content: '{{input:abc}}',
			projects: [],
		}),
		false,
	);
});

test('混合模板：占位符剥离后正常抽取提示变量', () => {
	const template = '- [ ] 给 {{谁}} 写报告\n{{hotkey:Alt+1}}\n{{command:ioto-settings:ioto-run-task}}';
	const { cleanedContent, commands } = parseEntryTemplateCommands(template);
	assert.equal(commands.length, 2);
	assert.deepEqual(extractEntryTemplateVariables(cleanedContent), [
		{ name: '谁', defaultValue: null },
	]);
	assert.equal(
		renderEntryTemplate(cleanedContent, { 谁: '小明' }, ctx()),
		'- [ ] 给 小明 写报告',
	);
});

test('isEntryTemplateValid：仅任务行 + 独立行占位符判合法', () => {
	assert.equal(
		isEntryTemplateValid({
			id: 't',
			name: 't',
			content: '- [ ]\n{{hotkey:Alt+1}}',
			projects: [],
		}),
		true,
	);
});

test('isEntryTemplateValid：纯占位符且无任务行仍非法', () => {
	assert.equal(
		isEntryTemplateValid({
			id: 't',
			name: 't',
			content: '{{command:a}}',
			projects: [],
		}),
		false,
	);
});

test('isEntryTemplateValid：首行非任务行仍非法', () => {
	assert.equal(
		isEntryTemplateValid({
			id: 't',
			name: 't',
			content: '说明\n- [ ] 任务\n{{command:a}}',
			projects: [],
		}),
		false,
	);
});

test('isEntryTemplateValid：转义占位符不算有效命令，空壳任务行仍非法', () => {
	assert.equal(
		isEntryTemplateValid({
			id: 't',
			name: 't',
			content: '- [ ]\n\\{{command:a}}',
			projects: [],
		}),
		false,
	);
});

test('isEntryTemplateValid：普通任务行回归不变', () => {
	assert.equal(
		isEntryTemplateValid({
			id: 't',
			name: 't',
			content: '- [ ] 有内容',
			projects: [],
		}),
		true,
	);
	assert.equal(
		isEntryTemplateValid({
			id: 't',
			name: 't',
			content: '- [ ]',
			projects: [],
		}),
		false,
	);
});

test('与 {{cursor}} / {{deliverable}} 混排：剥离顺序与渲染正确', () => {
	const template =
		'- [ ] 处理 {{deliverable}} {{cursor}}\n{{command:ioto-settings:ioto-run-task}}';
	const { cleanedContent, commands } = parseEntryTemplateCommands(template);
	assert.equal(commands.length, 1);
	assert.deepEqual(extractEntryTemplateVariables(cleanedContent), [
		{ name: 'deliverable', defaultValue: null },
	]);
	assert.equal(
		renderEntryTemplate(
			cleanedContent,
			{ deliverable: '[[A]]' },
			ctx(),
		),
		'- [ ] 处理 [[A]] %%Cursor%%',
	);
});

/* ------------------------- 快捷键归一化 ------------------------- */

test('normalizeHotkeySpec：别名归一与大小写不敏感', () => {
	assert.deepEqual(normalizeHotkeySpec('Alt+1', false), {
		modifiers: ['Alt'],
		key: '1',
	});
	assert.deepEqual(normalizeHotkeySpec('shift+ctrl+p', false), {
		modifiers: ['Ctrl', 'Shift'],
		key: 'p',
	});
	assert.deepEqual(normalizeHotkeySpec('Cmd + Option + A', true), {
		modifiers: ['Alt', 'Meta'],
		key: 'a',
	});
	assert.deepEqual(normalizeHotkeySpec('Command+Control+B', true), {
		modifiers: ['Ctrl', 'Meta'],
		key: 'b',
	});
});

test('normalizeHotkeySpec：Mod 按平台映射 Meta / Ctrl', () => {
	assert.deepEqual(normalizeHotkeySpec('Mod+Shift+P', true), {
		modifiers: ['Meta', 'Shift'],
		key: 'p',
	});
	assert.deepEqual(normalizeHotkeySpec('Mod+Shift+P', false), {
		modifiers: ['Ctrl', 'Shift'],
		key: 'p',
	});
});

test('normalizeHotkeySpec：修饰键顺序无关并去重', () => {
	assert.deepEqual(normalizeHotkeySpec('Shift+Alt+Shift+1', false), {
		modifiers: ['Alt', 'Shift'],
		key: '1',
	});
	assert.deepEqual(normalizeHotkeySpec('Alt+Shift+1', false), {
		modifiers: ['Alt', 'Shift'],
		key: '1',
	});
});

test('normalizeHotkeySpec：非法写法返回 null', () => {
	assert.equal(normalizeHotkeySpec('', false), null);
	assert.equal(normalizeHotkeySpec('Alt+', false), null);
	assert.equal(normalizeHotkeySpec('+', false), null);
	assert.equal(normalizeHotkeySpec('+A', false), null);
	assert.equal(normalizeHotkeySpec('Alt++A', false), null);
	assert.equal(normalizeHotkeySpec('   ', false), null);
});

/* ------------------------- 快捷键匹配 ------------------------- */

const table = [
	{
		commandId: 'cmd:input',
		bindings: [{ modifiers: ['Alt'], key: '1' }],
	},
	{
		commandId: 'cmd:output',
		bindings: [{ modifiers: ['Alt'], key: '2' }],
	},
	{
		commandId: 'cmd:palette',
		bindings: [{ modifiers: ['Mod', 'Shift'], key: 'P' }],
	},
];

test('matchHotkeyBindings：0 命中返回空数组', () => {
	assert.deepEqual(matchHotkeyBindings('Alt+9', table, false), []);
	assert.deepEqual(matchHotkeyBindings('Alt+', table, false), []);
});

test('matchHotkeyBindings：1 命中返回命令 ID', () => {
	assert.deepEqual(matchHotkeyBindings('alt+1', table, false), [
		'cmd:input',
	]);
	assert.deepEqual(matchHotkeyBindings('Alt+2', table, false), [
		'cmd:output',
	]);
});

test('matchHotkeyBindings：binding 中的 Mod 按平台归一', () => {
	assert.deepEqual(matchHotkeyBindings('Mod+Shift+P', table, false), [
		'cmd:palette',
	]);
	assert.deepEqual(matchHotkeyBindings('Cmd+Shift+P', table, true), [
		'cmd:palette',
	]);
	assert.deepEqual(matchHotkeyBindings('Ctrl+Shift+P', table, false), [
		'cmd:palette',
	]);
});

test('matchHotkeyBindings：多命中去重、保序', () => {
	const multi = [
		{
			commandId: 'cmd:a',
			bindings: [{ modifiers: ['Alt'], key: '1' }],
		},
		{
			commandId: 'cmd:b',
			bindings: [
				{ modifiers: ['Alt'], key: '1' },
				{ modifiers: ['Option'], key: '1' },
			],
		},
		{
			commandId: 'cmd:a',
			bindings: [{ modifiers: ['Alt'], key: '1' }],
		},
	];
	assert.deepEqual(matchHotkeyBindings('Alt+1', multi, false), [
		'cmd:a',
		'cmd:b',
	]);
});

test('matchHotkeyBindings：忽略字段缺失或非法 binding', () => {
	const messy = [
		{
			commandId: 'cmd:bad',
			bindings: [
				{},
				{ key: '' },
				{ modifiers: 'Alt', key: '1' },
			],
		},
		{
			commandId: 'cmd:good',
			bindings: [{ modifiers: ['Alt'], key: '1' }],
		},
	];
	assert.deepEqual(matchHotkeyBindings('Alt+1', messy, false), [
		'cmd:good',
	]);
});

/* ------------------------- 按键白名单与等待校验 ------------------------- */

test('parseEntryTemplateKeySpec：白名单合法按键与别名/大小写', () => {
	const plain = [
		['Enter', 'Enter'],
		['enter', 'Enter'],
		['Escape', 'Escape'],
		['esc', 'Escape'],
		['Tab', 'Tab'],
		['Backspace', 'Backspace'],
		['Delete', 'Delete'],
		['ArrowUp', 'ArrowUp'],
		['arrowdown', 'ArrowDown'],
		['ArrowLeft', 'ArrowLeft'],
		['ArrowRight', 'ArrowRight'],
		['Home', 'Home'],
		['End', 'End'],
	];
	for (const [input, key] of plain) {
		assert.deepEqual(
			parseEntryTemplateKeySpec(input),
			{ key, shift: false, mod: false },
			input,
		);
	}
	assert.deepEqual(parseEntryTemplateKeySpec('Shift+Enter'), {
		key: 'Enter',
		shift: true,
		mod: false,
	});
	assert.deepEqual(parseEntryTemplateKeySpec(' shift + enter '), {
		key: 'Enter',
		shift: true,
		mod: false,
	});
	assert.deepEqual(parseEntryTemplateKeySpec('Mod+Enter'), {
		key: 'Enter',
		shift: false,
		mod: true,
	});
	assert.deepEqual(parseEntryTemplateKeySpec('Shift+Mod+Enter'), {
		key: 'Enter',
		shift: true,
		mod: true,
	});
	assert.deepEqual(parseEntryTemplateKeySpec('Shift+Tab'), {
		key: 'Tab',
		shift: true,
		mod: false,
	});
});

test('parseEntryTemplateKeySpec：非法写法返回 null', () => {
	const invalid = [
		'',
		'   ',
		'Space',
		'Alt+1',
		'Ctrl+Enter',
		'Meta+Enter',
		'Shift+Shift+Enter',
		'Mod+Mod+Enter',
		'Shift+Backspace',
		'Mod+Tab',
		'Shift+Tab+ Enter',
		'Shift+',
		'+Enter',
		'Enter+Shift',
		'Alt+Shift+1',
	];
	for (const input of invalid) {
		assert.equal(parseEntryTemplateKeySpec(input), null, input);
	}
});

test('parseEntryTemplateWaitMs：合法正整数与单步 clamp', () => {
	assert.equal(parseEntryTemplateWaitMs('1'), 1);
	assert.equal(parseEntryTemplateWaitMs(' 600 '), 600);
	assert.equal(
		parseEntryTemplateWaitMs(String(ENTRY_TEMPLATE_WAIT_STEP_MAX_MS)),
		ENTRY_TEMPLATE_WAIT_STEP_MAX_MS,
	);
	assert.equal(parseEntryTemplateWaitMs('20000'), ENTRY_TEMPLATE_WAIT_STEP_MAX_MS);
});

test('parseEntryTemplateWaitMs：非法值返回 null', () => {
	const invalid = ['', '  ', '0', '-1', '1.5', '1e3', 'abc', '100ms', '+5'];
	for (const input of invalid) {
		assert.equal(parseEntryTemplateWaitMs(input), null, input);
	}
});
