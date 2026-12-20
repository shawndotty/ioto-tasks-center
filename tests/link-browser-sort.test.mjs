import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });
const {
	DEFAULT_LINK_BROWSER_SORT_MODE,
	LINK_BROWSER_SORT_MODE_ORDER,
	sortLinkEntries,
} = await jiti.import('../src/tasks-center/link-browser-sort.ts');

function entry(overrides) {
	return {
		path: '1-输入/默认.md',
		title: '默认',
		subPath: '1-输入/默认',
		kind: 'note',
		...overrides,
	};
}

const sample = [
	entry({ path: '1-输入/A.md', title: 'A', mtime: 300, ctime: 100 }),
	entry({ path: '1-输入/C.md', title: 'C', mtime: 100, ctime: 300 }),
	entry({ path: '1-输入/B.md', title: 'B', mtime: 200, ctime: 200 }),
];

test('常量：6 项顺序与默认值 updated-desc', () => {
	assert.deepEqual(LINK_BROWSER_SORT_MODE_ORDER, [
		'updated-desc',
		'updated-asc',
		'created-desc',
		'created-asc',
		'name-asc',
		'name-desc',
	]);
	assert.equal(DEFAULT_LINK_BROWSER_SORT_MODE, 'updated-desc');
});

test('6 种模式各自输出预期顺序', () => {
	const paths = (mode) =>
		sortLinkEntries(sample, mode).map((item) => item.title);
	assert.deepEqual(paths('updated-desc'), ['A', 'B', 'C']);
	assert.deepEqual(paths('updated-asc'), ['C', 'B', 'A']);
	assert.deepEqual(paths('created-desc'), ['C', 'B', 'A']);
	assert.deepEqual(paths('created-asc'), ['A', 'B', 'C']);
	assert.deepEqual(paths('name-asc'), ['A', 'B', 'C']);
	assert.deepEqual(paths('name-desc'), ['C', 'B', 'A']);
});

test('时间相等回退名称升序，再回退 path；0 是合法时间戳', () => {
	const entries = [
		entry({ path: '1-输入/b.md', title: 'b', mtime: 0, ctime: 5 }),
		entry({ path: '1-输入/a.md', title: 'a', mtime: 0, ctime: 5 }),
		entry({ path: '1-输入/z.md', title: 'z', mtime: 0, ctime: 5 }),
	];
	assert.deepEqual(
		sortLinkEntries(entries, 'updated-desc').map((item) => item.title),
		['a', 'b', 'z'],
	);
	assert.deepEqual(
		sortLinkEntries(entries, 'updated-asc').map((item) => item.title),
		['a', 'b', 'z'],
	);
});

test('缺失时间无论升降序都排在有时间条目之后，且缺失组内保持原顺序', () => {
	const entries = [
		entry({ path: 'external://x', title: 'X', kind: 'external' }),
		entry({ path: '1-输入/old.md', title: 'old', mtime: 10, ctime: 10 }),
		entry({ path: 'external://y', title: 'Y', kind: 'external' }),
		entry({ path: '1-输入/new.md', title: 'new', mtime: 50, ctime: 50 }),
	];
	for (const mode of [
		'updated-desc',
		'updated-asc',
		'created-desc',
		'created-asc',
	]) {
		const result = sortLinkEntries(entries, mode).map((item) => item.title);
		assert.deepEqual(
			result.slice(-2),
			['X', 'Y'],
			`${mode}: 缺失时间组应排在末尾且保持原顺序`,
		);
	}
	assert.deepEqual(
		sortLinkEntries(entries, 'updated-desc').map((item) => item.title),
		['new', 'old', 'X', 'Y'],
	);
	assert.deepEqual(
		sortLinkEntries(entries, 'updated-asc').map((item) => item.title),
		['old', 'new', 'X', 'Y'],
	);
});

test('名称排序：别名优先、空白别名回落 title、中文/大小写/数字/日期自然排序', () => {
	const entries = [
		entry({ path: '1-输入/raw1.md', title: '原始题', alias: 'Beta' }),
		entry({ path: '1-输入/raw2.md', title: 'alpha', alias: '   ' }),
		entry({ path: '1-输入/raw3.md', title: '笔记10' }),
		entry({ path: '1-输入/raw4.md', title: '笔记2' }),
		entry({ path: '1-输入/raw5.md', title: '晨会' }),
		entry({ path: '1-输入/raw6.md', title: '周会' }),
		entry({ path: '1-输入/raw7.md', title: '2026-12-20' }),
		entry({ path: '1-输入/raw8.md', title: '2026-12-3' }),
	];
	const titles = sortLinkEntries(entries, 'name-asc').map((item) =>
		item.alias?.trim() ? item.alias : item.title,
	);
	assert.deepEqual(titles, [
		'2026-12-3',
		'2026-12-20',
		'笔记2',
		'笔记10',
		'晨会',
		'周会',
		'alpha',
		'Beta',
	]);

	const names = sortLinkEntries(entries, 'name-asc').map((item) =>
		item.kind === 'external' ? item.title : item.alias?.trim() || item.title,
	);
	assert.deepEqual(names, titles);
});

test('名称排序：别名按首别名而非 title 排序；同名回退 path 升序', () => {
	const entries = [
		entry({ path: '1-输入/z.md', title: 'zzz', alias: '同名' }),
		entry({ path: '1-输入/a.md', title: 'aaa', alias: '同名' }),
		entry({ path: '1-输入/m.md', title: 'mmm', alias: '别的前面' }),
	];
	const asc = sortLinkEntries(entries, 'name-asc').map((item) => item.path);
	assert.deepEqual(asc, ['1-输入/m.md', '1-输入/a.md', '1-输入/z.md']);
	const desc = sortLinkEntries(entries, 'name-desc').map((item) => item.path);
	assert.deepEqual(desc, ['1-输入/a.md', '1-输入/z.md', '1-输入/m.md']);
});

test('外链：无时间排末尾，库内 file:// 有 mtime 按时间排；名称排序按 title', () => {
	const entries = [
		entry({
			path: 'https://example.com',
			title: 'Example',
			subPath: 'https://example.com',
			kind: 'external',
		}),
		entry({
			path: 'file:///vault/1-输入/in.md',
			title: '库内链接',
			subPath: 'file:///vault/1-输入/in.md',
			kind: 'external',
			targetPath: '1-输入/in.md',
			mtime: 999,
			ctime: 999,
		}),
		entry({ path: '1-输入/n.md', title: '笔记', mtime: 100, ctime: 100 }),
	];
	assert.deepEqual(
		sortLinkEntries(entries, 'updated-desc').map((item) => item.title),
		['库内链接', '笔记', 'Example'],
	);
	assert.deepEqual(
		sortLinkEntries(entries, 'name-asc').map((item) => item.title),
		['笔记', '库内链接', 'Example'],
	);
});

test('不可变性：返回新数组、原数组顺序不变、重复调用结果一致', () => {
	const original = [...sample];
	const first = sortLinkEntries(sample, 'updated-desc');
	const second = sortLinkEntries(sample, 'updated-desc');
	assert.notEqual(first, sample);
	assert.deepEqual(sample, original);
	assert.deepEqual(first, second);
	assert.deepEqual(
		sample.map((item) => item.title),
		['A', 'C', 'B'],
	);
});
