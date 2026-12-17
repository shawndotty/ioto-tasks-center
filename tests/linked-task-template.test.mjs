import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 外部入口「基于选中内容使用条目模板」候选/变量纯编排层（[[Plan-20261217-213823]] §4.3）。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});
const { collectLinkedEntryTemplates, resolveLinkedTemplateValues } =
	await jiti.import('../src/tasks-center/linked-task-template.ts');
const { renderEntryTemplate, buildEntryTemplateLines } = await jiti.import(
	'../src/tasks-center/task-entry-template.ts',
);

function makeConfig() {
	return {
		enabled: true,
		templates: [
			{
				id: 'no-var',
				name: '无提示变量',
				content: '- [ ] 纯任务',
				projects: [],
			},
			{
				id: 'only-builtin',
				name: '仅内置变量与动作',
				content: '- [ ] {{date}} {{command:itc-add-task}}',
				projects: [],
			},
			{
				id: 'one',
				name: '单变量',
				content: '- [ ] {{title:默认标题}}',
				projects: [],
			},
			{
				id: 'two',
				name: '双变量',
				content: '- [ ] {{a}} / {{b}}',
				projects: [],
			},
			{
				id: 'deliverable',
				name: '交付物变量',
				content: '- [ ] {{deliverable}}',
				projects: [],
			},
			{
				id: 'project-only',
				name: '限定项目',
				content: '- [ ] {{x}}',
				projects: ['项目A'],
			},
		],
	};
}

test('collectLinkedEntryTemplates 过滤 0 提示变量模板与项目不匹配模板', () => {
	const candidates = collectLinkedEntryTemplates(makeConfig(), '项目B');
	assert.deepEqual(
		candidates.map((candidate) => candidate.template.id),
		['one', 'two', 'deliverable'],
	);
});

test('collectLinkedEntryTemplates 项目限定的模板在匹配项目下纳入候选', () => {
	const candidates = collectLinkedEntryTemplates(makeConfig(), '项目A');
	assert.deepEqual(
		candidates.map((candidate) => candidate.template.id),
		['one', 'two', 'deliverable', 'project-only'],
	);
});

test('collectLinkedEntryTemplates 配置未启用时返回空候选', () => {
	const config = { ...makeConfig(), enabled: false };
	assert.deepEqual(collectLinkedEntryTemplates(config, '项目B'), []);
});

test('collectLinkedEntryTemplates 剥离动作占位符后正文不再含动作 token', () => {
	const candidates = collectLinkedEntryTemplates(makeConfig(), '项目B');
	const one = candidates.find((candidate) => candidate.template.id === 'one');
	assert.ok(one);
	assert.equal(one.variables.length, 1);
	assert.equal(one.variables[0].name, 'title');
	assert.equal(one.cleanedContent, '- [ ] {{title:默认标题}}');
});

test('resolveLinkedTemplateValues：恰好 1 个提示变量时用选中内容自动覆盖默认值', () => {
	const candidates = collectLinkedEntryTemplates(makeConfig(), '项目B');
	const one = candidates.find((candidate) => candidate.template.id === 'one');
	const resolution = resolveLinkedTemplateValues(one, '选中内容');
	assert.deepEqual(resolution, {
		mode: 'auto',
		values: { title: '选中内容' },
	});

	const rendered = renderEntryTemplate(one.cleanedContent, resolution.values, {
		now: new Date('2026-12-17T12:00:00'),
		project: '项目B',
		subject: '主题',
	});
	const built = buildEntryTemplateLines(rendered, {
		line: '- [ ] ',
		indentLevel: 0,
		listMarker: '- ',
	});
	assert.deepEqual(built.lines, ['- [ ] 选中内容']);
});

test('resolveLinkedTemplateValues：>1 个提示变量走弹窗（不预填）', () => {
	const candidates = collectLinkedEntryTemplates(makeConfig(), '项目B');
	const two = candidates.find((candidate) => candidate.template.id === 'two');
	const resolution = resolveLinkedTemplateValues(two, '选中内容');
	assert.equal(resolution.mode, 'modal');
	assert.deepEqual(
		resolution.variables.map((variable) => variable.name),
		['a', 'b'],
	);
});

test('{{deliverable}} 作为普通提示变量参与单变量自动注入', () => {
	const candidates = collectLinkedEntryTemplates(makeConfig(), '项目B');
	const deliverable = candidates.find(
		(candidate) => candidate.template.id === 'deliverable',
	);
	const resolution = resolveLinkedTemplateValues(deliverable, '交付物文本');
	assert.equal(resolution.mode, 'auto');
	assert.deepEqual(resolution.values, { deliverable: '交付物文本' });
});
