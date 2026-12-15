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
	TEMPLATE_BUNDLE_FORMAT,
	TEMPLATE_BUNDLE_VERSION,
	MAX_TEMPLATE_IMPORT_BYTES,
	serializeTemplateBundle,
	getTemplateExportFilename,
	parseTemplateImport,
	selectTemplatesForExport,
	buildEntryTemplateImportPlan,
	buildBatchTemplateImportPlan,
} = await jiti.import('../src/tasks-center/template-transfer.ts');

const entry = (overrides = {}) => ({
	id: 'entry-1',
	name: '条目模板',
	description: '说明',
	content: '- [ ] 正文 {{var:默认}}',
	projects: [],
	...overrides,
});

const batch = (overrides = {}) => ({
	id: 'batch-1',
	name: '批量模板',
	levelTaskTypes: ['normal', 'topic', 'plan'],
	listContent: '- 父任务\n  - 子任务',
	projects: [],
	...overrides,
});

function entryOptions(overrides = {}) {
	return {
		availableProjects: [],
		duplicateSuffix: ' 副本',
		...overrides,
	};
}

function batchOptions(overrides = {}) {
	return {
		availableProjects: [],
		duplicateSuffix: ' (Copy)',
		...overrides,
	};
}

function wrapBundle(kind, templates, overrides = {}) {
	return JSON.stringify({
		format: TEMPLATE_BUNDLE_FORMAT,
		version: TEMPLATE_BUNDLE_VERSION,
		kind,
		exportedAt: '2026-12-15T09:22:47.000Z',
		templates,
		...overrides,
	});
}

/* ------------------------- 导出 ------------------------- */

test('serializeTemplateBundle 条目封包字段完整且只导出白名单字段', () => {
	const now = new Date('2026-12-15T09:22:47.000Z');
	const text = serializeTemplateBundle(
		'entry',
		[
			{
				...entry({ projects: ['A'] }),
				enabled: true,
				unknownField: 'x',
			},
			entry({ id: 'entry-2', name: '无说明', description: undefined }),
		],
		now,
	);

	assert.ok(text.endsWith('\n'));
	const bundle = JSON.parse(text);
	assert.deepEqual(Object.keys(bundle), [
		'format',
		'version',
		'kind',
		'exportedAt',
		'templates',
	]);
	assert.equal(bundle.format, 'ioto-tasks-center-templates');
	assert.equal(bundle.version, 1);
	assert.equal(bundle.kind, 'entry');
	assert.equal(bundle.exportedAt, now.toISOString());
	assert.deepEqual(Object.keys(bundle.templates[0]), [
		'id',
		'name',
		'description',
		'content',
		'projects',
	]);
	assert.equal('enabled' in bundle.templates[0], false);
	assert.equal('unknownField' in bundle.templates[0], false);
	assert.deepEqual(bundle.templates[0].projects, ['A']);
	assert.equal('description' in bundle.templates[1], false);
});

test('serializeTemplateBundle 批量封包字段正确且不含 enabled', () => {
	const text = serializeTemplateBundle(
		'batch',
		[{ ...batch({ projects: ['P'] }), enabled: true }],
		new Date('2026-12-15T00:00:00.000Z'),
	);
	const bundle = JSON.parse(text);
	assert.equal(bundle.kind, 'batch');
	assert.deepEqual(Object.keys(bundle.templates[0]), [
		'id',
		'name',
		'levelTaskTypes',
		'listContent',
		'projects',
	]);
	assert.deepEqual(bundle.templates[0].levelTaskTypes, [
		'normal',
		'topic',
		'plan',
	]);
	assert.equal('enabled' in bundle.templates[0], false);
});

test('getTemplateExportFilename 按本地时间生成固定格式文件名', () => {
	const now = new Date(2026, 11, 15, 9, 5, 7);
	assert.equal(
		getTemplateExportFilename('entry', now),
		'ioto-tasks-center-entry-templates-20261215-090507.json',
	);
	assert.equal(
		getTemplateExportFilename('batch', now),
		'ioto-tasks-center-batch-templates-20261215-090507.json',
	);
});

/* ------------------------- 往返与解析 ------------------------- */

test('条目导出 → 解析 → 合并往返保留特殊正文原样', () => {
	const content =
		'- [ ] 第一行 {{var:默认值}}\r\n  - [ ] 子任务 #ioto/star\n说明 \\{{literal}} %%Cursor%%\n- [ ] 末尾';
	const original = entry({
		content,
		description: '含特殊字符',
		projects: ['项目A'],
	});
	const text = serializeTemplateBundle('entry', [original]);
	const parsed = parseTemplateImport('entry', text);
	assert.equal(parsed.ok, true);
	assert.equal(parsed.rawTemplates.length, 1);

	const result = buildEntryTemplateImportPlan(
		parsed.rawTemplates,
		[],
		entryOptions(),
	);
	assert.equal(result.ok, true);
	assert.equal(result.plan.added, 1);
	const imported = result.plan.incoming[0];
	assert.equal(imported.id, original.id);
	assert.equal(imported.name, original.name);
	assert.equal(imported.description, original.description);
	assert.equal(imported.content, content);
	assert.deepEqual(imported.projects, ['项目A']);
});

test('批量导出 → 解析 → 合并往返保留列表正文原样', () => {
	const listContent = '- 父任务\r\n  - 子任务 {{x}}\n- 第二个';
	const original = batch({ listContent });
	const text = serializeTemplateBundle('batch', [original]);
	const parsed = parseTemplateImport('batch', text);
	assert.equal(parsed.ok, true);
	const result = buildBatchTemplateImportPlan(
		parsed.rawTemplates,
		[],
		batchOptions(),
	);
	assert.equal(result.ok, true);
	const imported = result.plan.incoming[0];
	assert.equal(imported.listContent, listContent);
	assert.deepEqual(imported.levelTaskTypes, original.levelTaskTypes);
});

test('兼容裸数组嗅探条目与批量', () => {
	const rawEntries = JSON.stringify([
		{ id: 'e1', name: '条目', content: '- [ ] 正文', projects: [] },
	]);
	const entryParsed = parseTemplateImport('entry', rawEntries);
	assert.equal(entryParsed.ok, true);
	assert.equal(entryParsed.rawTemplates.length, 1);
	assert.deepEqual(parseTemplateImport('batch', rawEntries), {
		ok: false,
		error: 'kindMismatch',
	});

	const rawBatches = JSON.stringify([
		{ id: 'b1', name: '批量', listContent: '- 项', projects: [] },
	]);
	const batchParsed = parseTemplateImport('batch', rawBatches);
	assert.equal(batchParsed.ok, true);
	assert.deepEqual(parseTemplateImport('entry', rawBatches), {
		ok: false,
		error: 'kindMismatch',
	});
});

test('兼容裸数组旧批量 taskType 字段迁移', () => {
	const rawBatches = JSON.stringify([
		{
			id: 'b-legacy',
			name: '旧批量',
			taskType: 'topic',
			listContent: '- 项',
			projects: [],
		},
	]);
	const parsed = parseTemplateImport('batch', rawBatches);
	assert.equal(parsed.ok, true);
	const result = buildBatchTemplateImportPlan(
		parsed.rawTemplates,
		[],
		batchOptions(),
	);
	assert.equal(result.ok, true);
	assert.deepEqual(result.plan.incoming[0].levelTaskTypes, [
		'topic',
		'topic',
		'topic',
	]);
});

test('非法输入返回对应错误', () => {
	assert.deepEqual(parseTemplateImport('entry', ''), {
		ok: false,
		error: 'emptyFile',
	});
	assert.deepEqual(parseTemplateImport('entry', '   \n\t'), {
		ok: false,
		error: 'emptyFile',
	});
	assert.deepEqual(
		parseTemplateImport(
			'entry',
			'x'.repeat(MAX_TEMPLATE_IMPORT_BYTES + 1),
		),
		{ ok: false, error: 'tooLarge' },
	);
	assert.deepEqual(parseTemplateImport('entry', '{bad json'), {
		ok: false,
		error: 'invalidJson',
	});
	assert.deepEqual(parseTemplateImport('entry', '123'), {
		ok: false,
		error: 'invalidRoot',
	});
	assert.deepEqual(parseTemplateImport('entry', '"text"'), {
		ok: false,
		error: 'invalidRoot',
	});
	assert.deepEqual(parseTemplateImport('entry', 'null'), {
		ok: false,
		error: 'invalidRoot',
	});
	assert.deepEqual(
		parseTemplateImport(
			'entry',
			wrapBundle('entry', [{}, {}], { templates: 'not-array' }),
		),
		{ ok: false, error: 'invalidRoot' },
	);
	assert.deepEqual(parseTemplateImport('entry', '{}'), {
		ok: false,
		error: 'formatMismatch',
	});
	assert.deepEqual(
		parseTemplateImport(
			'entry',
			wrapBundle('entry', [entry()], { format: 'other-format' }),
		),
		{ ok: false, error: 'formatMismatch' },
	);
	assert.deepEqual(
		parseTemplateImport('entry', wrapBundle('batch', [batch()])),
		{ ok: false, error: 'kindMismatch' },
	);
	assert.deepEqual(
		parseTemplateImport(
			'entry',
			wrapBundle('entry', [entry()], { version: 2 }),
		),
		{ ok: false, error: 'unsupportedVersion' },
	);
	assert.deepEqual(parseTemplateImport('entry', wrapBundle('entry', [])), {
		ok: false,
		error: 'emptyTemplates',
	});
	assert.deepEqual(parseTemplateImport('entry', '[]'), {
		ok: false,
		error: 'emptyTemplates',
	});
	assert.deepEqual(
		parseTemplateImport('entry', JSON.stringify([{ name: 'x' }])),
		{ ok: false, error: 'kindMismatch' },
	);
	assert.deepEqual(
		parseTemplateImport(
			'entry',
			JSON.stringify([{ content: '- [ ] x', listContent: '- y' }]),
		),
		{ ok: false, error: 'kindMismatch' },
	);
});

/* ------------------------- 合法性跳过 ------------------------- */

test('条目无效条目跳过并记录序号与名称', () => {
	const raw = [
		{ id: 'x1', name: '   ', content: '- [ ] 合法正文' },
		{ id: 'x2', name: '坏正文', content: '不是任务行' },
		42,
		{ id: 'x3', name: '合法模板', content: '- [ ] 正文' },
	];
	const result = buildEntryTemplateImportPlan(raw, [], entryOptions());
	assert.equal(result.ok, true);
	assert.equal(result.plan.added, 1);
	assert.deepEqual(
		result.plan.invalid.map((issue) => issue.index),
		[0, 1, 2],
	);
	assert.deepEqual(
		result.plan.invalid.map((issue) => issue.name),
		['', '坏正文', ''],
	);
	assert.equal(result.plan.incoming[0].name, '合法模板');
});

test('批量无效条目跳过（空名称 / 列表解析为空）', () => {
	const raw = [
		{ id: 'b1', name: '', listContent: '- 项' },
		{ id: 'b2', name: '空列表', listContent: '没有列表项' },
		{ id: 'b3', name: '合法', listContent: '- 项' },
	];
	const result = buildBatchTemplateImportPlan(raw, [], batchOptions());
	assert.equal(result.ok, true);
	assert.equal(result.plan.added, 1);
	assert.deepEqual(
		result.plan.invalid.map((issue) => issue.index),
		[0, 1],
	);
	assert.deepEqual(
		result.plan.invalid.map((issue) => issue.name),
		['', '空列表'],
	);
});

/* ------------------------- 冲突与合并 ------------------------- */

test('完全重复条目跳过（项目顺序差异不影响判重）', () => {
	const existing = [
		entry({
			id: 'e1',
			name: '重复模板',
			description: undefined,
			content: '- [ ] 相同',
			projects: ['A', 'B'],
		}),
	];
	const raw = [
		{
			id: 'e1',
			name: '重复模板',
			content: '- [ ] 相同',
			projects: ['B', 'A'],
		},
	];
	const result = buildEntryTemplateImportPlan(raw, existing, entryOptions());
	assert.equal(result.ok, false);
	assert.equal(result.error, 'emptyTemplates');
	assert.equal(result.skippedDuplicates, 1);
	assert.deepEqual(result.skippedDuplicateItems, [
		{ index: 0, name: '重复模板' },
	]);
});

test('导入文件内部完全重复跳过', () => {
	const raw = [
		entry({ id: 'e-same', name: '模板', content: '- [ ] 相同' }),
		entry({ id: 'e-same', name: '模板', content: '- [ ] 相同' }),
	];
	const result = buildEntryTemplateImportPlan(raw, [], entryOptions());
	assert.equal(result.ok, true);
	assert.equal(result.plan.added, 1);
	assert.equal(result.plan.skippedDuplicates, 1);
	assert.equal(result.plan.templates.length, 1);
});

test('全部无效时返回 emptyTemplates 并给出跳过统计', () => {
	const raw = [{ name: '', content: '- [ ] x' }, 'oops'];
	const result = buildEntryTemplateImportPlan(raw, [], entryOptions());
	assert.equal(result.ok, false);
	assert.equal(result.error, 'emptyTemplates');
	assert.equal(result.skippedDuplicates, 0);
	assert.equal(result.invalid.length, 2);
});

test('id 冲突但内容不同时重生成新 id', () => {
	const existing = [
		entry({ id: 'e1', name: '原有', content: '- [ ] 原有正文' }),
	];
	const raw = [{ id: 'e1', name: '导入', content: '- [ ] 新正文' }];
	const result = buildEntryTemplateImportPlan(raw, existing, entryOptions());
	assert.equal(result.ok, true);
	assert.equal(result.plan.added, 1);
	const imported = result.plan.incoming[0];
	assert.notEqual(imported.id, 'e1');
	assert.equal(imported.content, '- [ ] 新正文');
	assert.equal(result.plan.templates.length, 2);
	assert.equal(result.plan.templates[0].id, 'e1');
	assert.equal(result.plan.templates[1].id, imported.id);
});

test('导入文件内部 id 冲突但内容不同时重生成新 id', () => {
	const raw = [
		{ id: 'same', name: '甲', content: '- [ ] 甲' },
		{ id: 'same', name: '乙', content: '- [ ] 乙' },
	];
	const result = buildEntryTemplateImportPlan(raw, [], entryOptions());
	assert.equal(result.ok, true);
	assert.equal(result.plan.added, 2);
	const [first, second] = result.plan.incoming;
	assert.equal(first.id, 'same');
	assert.notEqual(second.id, 'same');
});

test('名称冲突追加后缀并递增编号（含与现有条目冲突）', () => {
	const existing = [
		entry({ id: 'e1', name: '同名', content: '- [ ] 现有' }),
		entry({ id: 'e2', name: '同名 副本', content: '- [ ] 已有副本' }),
		entry({ id: 'e3', name: '同名 副本 2', content: '- [ ] 已有副本2' }),
	];
	const raw = [
		{ id: 'new-1', name: '同名', content: '- [ ] 导入' },
	];
	const result = buildEntryTemplateImportPlan(raw, existing, entryOptions());
	assert.equal(result.ok, true);
	const imported = result.plan.incoming[0];
	assert.equal(imported.name, '同名 副本 3');
	assert.deepEqual(result.plan.renamed, [
		{ index: 0, from: '同名', to: '同名 副本 3' },
	]);
});

test('导入文件内部名称冲突按同一规则去重', () => {
	const raw = [
		{ id: 'a', name: '模板', content: '- [ ] 一' },
		{ id: 'b', name: '模板', content: '- [ ] 二' },
		{ id: 'c', name: '模板', content: '- [ ] 三' },
	];
	const result = buildEntryTemplateImportPlan(raw, [], entryOptions());
	assert.equal(result.ok, true);
	assert.deepEqual(
		result.plan.incoming.map((item) => item.name),
		['模板', '模板 副本', '模板 副本 2'],
	);
	assert.deepEqual(
		result.plan.renamed.map((item) => [item.index, item.to]),
		[
			[1, '模板 副本'],
			[2, '模板 副本 2'],
		],
	);
});

test('批量模板冲突处理：id 重生成 + 后缀使用传入文案', () => {
	const existing = [
		batch({ id: 'b1', name: '批量', listContent: '- 旧' }),
	];
	const raw = [
		{ id: 'b1', name: '批量', listContent: '- 新' },
		{ id: 'b2', name: '批量', listContent: '- 另一个' },
	];
	const result = buildBatchTemplateImportPlan(
		raw,
		existing,
		batchOptions(),
	);
	assert.equal(result.ok, true);
	assert.equal(result.plan.added, 2);
	const [first, second] = result.plan.incoming;
	assert.notEqual(first.id, 'b1');
	assert.equal(first.name, '批量 (Copy)');
	assert.equal(second.name, '批量 (Copy) 2');
	assert.equal(result.plan.renamed.length, 2);
});

/* ------------------------- 项目提示与顺序 ------------------------- */

test('missingProjects 收集不存在项目并去重；空 availableProjects 不告警', () => {
	const raw = [
		{ id: 'e1', name: '一', content: '- [ ] 一', projects: ['B', 'C', 'C'] },
		{ id: 'e2', name: '二', content: '- [ ] 二', projects: ['D'] },
		{ id: 'e3', name: '三', content: '- [ ] 三', projects: [] },
	];
	const withAvailable = buildEntryTemplateImportPlan(
		raw,
		[],
		entryOptions({ availableProjects: ['A', 'B'] }),
	);
	assert.equal(withAvailable.ok, true);
	assert.deepEqual(withAvailable.plan.missingProjects, ['C', 'D']);
	assert.deepEqual(withAvailable.plan.incoming[0].projects, ['B', 'C', 'C']);

	const withEmpty = buildEntryTemplateImportPlan(
		raw,
		[],
		entryOptions({ availableProjects: [] }),
	);
	assert.equal(withEmpty.ok, true);
	assert.deepEqual(withEmpty.plan.missingProjects, []);
});

test('保留现有顺序并将新增按文件顺序追加到末尾', () => {
	const existing = [
		entry({ id: 'old-1', name: '旧一', content: '- [ ] 旧一' }),
		entry({ id: 'old-2', name: '旧二', content: '- [ ] 旧二' }),
	];
	const raw = [
		{ id: 'new-1', name: '新一', content: '- [ ] 新一' },
		{ id: 'new-2', name: '新二', content: '- [ ] 新二' },
	];
	const result = buildEntryTemplateImportPlan(raw, existing, entryOptions());
	assert.equal(result.ok, true);
	assert.deepEqual(
		result.plan.templates.map((item) => item.id),
		['old-1', 'old-2', 'new-1', 'new-2'],
	);
	assert.equal(existing.length, 2);
	assert.deepEqual(
		result.plan.incoming.map((item) => item.id),
		['new-1', 'new-2'],
	);
});

/* ------------------------- 导出选择 ------------------------- */

test('selectTemplatesForExport 乱序索引按原列表顺序返回', () => {
	const templates = [
		entry({ id: 'e1', name: '一' }),
		entry({ id: 'e2', name: '二' }),
		entry({ id: 'e3', name: '三' }),
	];
	const selected = selectTemplatesForExport(templates, [2, 0]);
	assert.deepEqual(
		selected.map((item) => item.id),
		['e1', 'e3'],
	);
});

test('selectTemplatesForExport 去重并忽略越界与非整数索引', () => {
	const templates = [
		entry({ id: 'e1', name: '一' }),
		entry({ id: 'e2', name: '二' }),
	];
	const selected = selectTemplatesForExport(templates, [
		1,
		1,
		-1,
		2,
		1.5,
		Number.NaN,
		Number.POSITIVE_INFINITY,
		0,
	]);
	assert.deepEqual(
		selected.map((item) => item.id),
		['e1', 'e2'],
	);
});

test('selectTemplatesForExport 空索引与空列表返回空数组且不修改入参', () => {
	const templates = [entry({ id: 'e1' }), entry({ id: 'e2' })];
	const ordered = [...templates];
	const indices = [1, 0];
	const selected = selectTemplatesForExport(templates, indices);
	assert.notEqual(selected, templates);
	assert.deepEqual(templates, ordered);
	assert.deepEqual(indices, [1, 0]);
	assert.deepEqual(selectTemplatesForExport(templates, []), []);
	assert.deepEqual(selectTemplatesForExport([], [0, 1]), []);
});

test('导出子集序列化仅含所选模板且顺序与原列表一致', () => {
	const entryTemplates = [
		entry({ id: 'e1', name: '一' }),
		entry({ id: 'e2', name: '二' }),
		entry({ id: 'e3', name: '三', projects: ['A'] }),
	];
	const entrySelected = selectTemplatesForExport(entryTemplates, [2, 0]);
	const entryBundle = JSON.parse(
		serializeTemplateBundle('entry', entrySelected),
	);
	assert.deepEqual(
		entryBundle.templates.map((item) => item.id),
		['e1', 'e3'],
	);
	assert.deepEqual(Object.keys(entryBundle.templates[0]), [
		'id',
		'name',
		'description',
		'content',
		'projects',
	]);
	assert.equal('enabled' in entryBundle.templates[0], false);

	const batchTemplates = [
		batch({ id: 'b1', name: '一' }),
		batch({ id: 'b2', name: '二' }),
	];
	const batchSelected = selectTemplatesForExport(batchTemplates, [1]);
	const batchBundle = JSON.parse(
		serializeTemplateBundle('batch', batchSelected),
	);
	assert.deepEqual(
		batchBundle.templates.map((item) => item.id),
		['b2'],
	);
	assert.equal('enabled' in batchBundle.templates[0], false);
});

test('导出的子集文件可正常解析并生成导入计划', () => {
	const entryText = serializeTemplateBundle(
		'entry',
		selectTemplatesForExport(
			[
				entry({ id: 'e1', name: '一', content: '- [ ] 一' }),
				entry({ id: 'e2', name: '二', content: '- [ ] 二' }),
			],
			[1],
		),
	);
	const entryParsed = parseTemplateImport('entry', entryText);
	assert.equal(entryParsed.ok, true);
	assert.equal(entryParsed.rawTemplates.length, 1);
	const entryPlan = buildEntryTemplateImportPlan(
		entryParsed.rawTemplates,
		[],
		entryOptions(),
	);
	assert.equal(entryPlan.ok, true);
	assert.equal(entryPlan.plan.added, 1);
	assert.equal(entryPlan.plan.incoming[0].id, 'e2');

	const batchText = serializeTemplateBundle(
		'batch',
		selectTemplatesForExport(
			[
				batch({ id: 'b1', name: '一', listContent: '- 一' }),
				batch({ id: 'b2', name: '二', listContent: '- 二' }),
			],
			[0],
		),
	);
	const batchParsed = parseTemplateImport('batch', batchText);
	assert.equal(batchParsed.ok, true);
	assert.equal(batchParsed.rawTemplates.length, 1);
	const batchPlan = buildBatchTemplateImportPlan(
		batchParsed.rawTemplates,
		[],
		batchOptions(),
	);
	assert.equal(batchPlan.ok, true);
	assert.equal(batchPlan.plan.added, 1);
	assert.equal(batchPlan.plan.incoming[0].id, 'b1');
});
