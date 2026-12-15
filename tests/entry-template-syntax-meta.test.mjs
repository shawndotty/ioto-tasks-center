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
	ENTRY_TEMPLATE_ACTION_WAIT_BUDGET_MS,
	ENTRY_TEMPLATE_BUILTIN_VARIABLES,
	ENTRY_TEMPLATE_COMMAND_KEYWORDS,
	ENTRY_TEMPLATE_DELIVERABLE_VARIABLE,
	ENTRY_TEMPLATE_KEY_SPECS,
	ENTRY_TEMPLATE_WAIT_PRESETS_MS,
	ENTRY_TEMPLATE_WAIT_STEP_MAX_MS,
	getEntryTemplateKeyToken,
	getEntryTemplateKeywordSkeleton,
	getEntryTemplateKeywordSkeletons,
	getEntryTemplateVariableChips,
	getEntryTemplateWaitToken,
} = await jiti.import('../src/tasks-center/entry-template-syntax-meta.ts');
const {
	parseEntryTemplateKeySpec,
	parseEntryTemplateWaitMs,
} = await jiti.import(
	'../src/tasks-center/task-entry-template-command.ts',
);

test('ENTRY_TEMPLATE_KEY_SPECS：白名单每项都能被解析器接受', () => {
	for (const spec of ENTRY_TEMPLATE_KEY_SPECS) {
		assert.notEqual(
			parseEntryTemplateKeySpec(spec),
			null,
			`按键 ${spec} 应通过白名单解析`,
		);
	}
	assert.equal(parseEntryTemplateKeySpec('Alt+1'), null);
	assert.equal(parseEntryTemplateKeySpec('Space'), null);
});

test('等待预设与上限：每个预设都是合法等待时长', () => {
	for (const ms of ENTRY_TEMPLATE_WAIT_PRESETS_MS) {
		assert.equal(parseEntryTemplateWaitMs(String(ms)), ms);
		assert.ok(ms <= ENTRY_TEMPLATE_WAIT_STEP_MAX_MS);
	}
	assert.ok(ENTRY_TEMPLATE_ACTION_WAIT_BUDGET_MS >= ENTRY_TEMPLATE_WAIT_STEP_MAX_MS);
});

test('关键字骨架与解析关键字列表一致', () => {
	const skeletons = getEntryTemplateKeywordSkeletons();
	assert.deepEqual(
		skeletons.map((item) => item.kind),
		[...ENTRY_TEMPLATE_COMMAND_KEYWORDS],
	);
	for (const item of skeletons) {
		assert.equal(item.keyword, item.kind);
		assert.equal(item.skeleton, `{{${item.kind}:}}`);
		assert.equal(item.cursorBack, 2);
		assert.equal(getEntryTemplateKeywordSkeleton(item.kind), item.skeleton);
	}
});

test('内置变量芯片：顺序与常量一致且包含交付物变量', () => {
	const chips = getEntryTemplateVariableChips();
	const names = chips.map((chip) => chip.name);
	assert.deepEqual(
		names.slice(0, ENTRY_TEMPLATE_BUILTIN_VARIABLES.length),
		[...ENTRY_TEMPLATE_BUILTIN_VARIABLES],
	);
	assert.ok(names.includes(ENTRY_TEMPLATE_DELIVERABLE_VARIABLE));
	assert.equal(new Set(names).size, names.length);
	for (const chip of chips) {
		assert.equal(chip.token, `{{${chip.name}}}`);
		assert.equal(
			chip.builtin,
			ENTRY_TEMPLATE_BUILTIN_VARIABLES.includes(chip.name),
		);
	}
});

test('按键与等待 token 生成器', () => {
	assert.equal(getEntryTemplateKeyToken('Shift+Tab'), '{{key:Shift+Tab}}');
	assert.equal(getEntryTemplateWaitToken(800), '{{wait:800}}');
});
