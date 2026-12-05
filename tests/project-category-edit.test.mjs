import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';
import { TFile } from './stubs/obsidian.mjs';

// 源码经 project-metadata / helpter 间接依赖 obsidian 运行时，按既有惯例 alias 到桩。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

const {
	normalizeCategoryInput,
	buildCategoryPickerOptions,
	planCategoryChange,
	changeProjectCategory,
} = await jiti.import('../src/tasks-center/project-category-edit.ts');

function createFakeApp(initialContent) {
	const file = new TFile('任务/项目A/_project.md');
	let written = '';
	return {
		app: {
			vault: {
				getAbstractFileByPath: () => file,
				read: async () => initialContent,
				modify: async (_file, content) => {
					written = content;
				},
			},
		},
		getWritten: () => written,
	};
}

// --- normalizeCategoryInput ---

test('normalizeCategoryInput 去首尾空格，空值归一为 null', () => {
	assert.equal(normalizeCategoryInput('  研发  '), '研发');
	assert.equal(normalizeCategoryInput('   '), null);
	assert.equal(normalizeCategoryInput(''), null);
	assert.equal(normalizeCategoryInput(null), null);
	assert.equal(normalizeCategoryInput(undefined), null);
});

// --- buildCategoryPickerOptions ---

test('buildCategoryPickerOptions 前插未分类、尾插新增分类，中间去重排序', () => {
	assert.deepEqual(buildCategoryPickerOptions([' B ', 'A', ''], ['A', 'C', undefined]), [
		{ kind: 'empty' },
		{ kind: 'existing', name: 'A' },
		{ kind: 'existing', name: 'B' },
		{ kind: 'existing', name: 'C' },
		{ kind: 'new' },
	]);
});

test('buildCategoryPickerOptions 无配置、无已用时只剩两个哨兵', () => {
	assert.deepEqual(buildCategoryPickerOptions([], []), [
		{ kind: 'empty' },
		{ kind: 'new' },
	]);
});

// --- planCategoryChange ---

test('planCategoryChange 未分类 → category:null，无 newOption', () => {
	assert.deepEqual(planCategoryChange({ kind: 'empty' }), {
		category: null,
		newOption: null,
	});
});

test('planCategoryChange 既有分类 → 直接用 trim 后的名字，无 newOption', () => {
	assert.deepEqual(planCategoryChange({ kind: 'existing', name: ' 研发 ' }), {
		category: '研发',
		newOption: null,
	});
});

test('planCategoryChange 新增分类 → 同时给出 newOption', () => {
	assert.deepEqual(planCategoryChange({ kind: 'new', name: ' 运营 ' }), {
		category: '运营',
		newOption: '运营',
	});
});

test('planCategoryChange 取消返回 null', () => {
	assert.equal(planCategoryChange(null), null);
});

// --- changeProjectCategory ---

test('changeProjectCategory 新增分类只写一次设置列表，再写 metadata', async () => {
	const added = [];
	const { app, getWritten } = createFakeApp(
		'---\nIOTOProject:\n  category: "旧"\n---\n',
	);
	const ok = await changeProjectCategory(
		app,
		'任务',
		'项目A',
		{ category: '运营', newOption: '运营' },
		async (name) => {
			added.push(name);
		},
	);
	assert.equal(ok, true);
	assert.deepEqual(added, ['运营']);
	assert.match(getWritten(), /category: "运营"/);
});

test('changeProjectCategory 未分类写入 category:null 会删键', async () => {
	const { app, getWritten } = createFakeApp(
		'---\nIOTOProject:\n  category: "研发"\n---\n',
	);
	const ok = await changeProjectCategory(
		app,
		'任务',
		'项目A',
		{ category: null, newOption: null },
		async () => {
			throw new Error('未分类不应写设置列表');
		},
	);
	assert.equal(ok, true);
	assert.doesNotMatch(getWritten(), /category/);
});
