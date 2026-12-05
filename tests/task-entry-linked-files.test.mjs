import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });
const {
	collectEntryLinktexts,
	resolveEntryLinkedFiles,
} = await jiti.import(
	'../src/tasks-center/task-entry-linked-files.ts',
);

/** 模拟生产 resolver：先剥别名，再由 parseLinktext 切 subpath（此处用字符串近似）。 */
function fakeResolve(table) {
	return (linktext) => {
		const path = linktext
			.split('|')[0]
			.split('#')[0]
			.replace(/\^[^\s]*$/, '');
		return table[path] ?? null;
	};
}

test('@[[…]] / ![[…]] / 别名 / #锚点 / ^块id 都抽到并交给 resolver', () => {
	const lines = [
		'- [ ] 任务 @[[甲]] 与 ![[乙]]',
		'  - @[[丙|显示名]]、[[丁#标题]]、[[戊^block-id]]',
	];
	const links = collectEntryLinktexts(lines);
	assert.deepEqual(links, ['甲', '乙', '丙|显示名', '丁#标题', '戊^block-id']);

	const table = {
		甲: { path: '甲.md', basename: '甲' },
		乙: { path: '乙.md', basename: '乙' },
		丙: { path: '丙.md', basename: '丙' },
		丁: { path: '丁.md', basename: '丁' },
		戊: { path: '戊.md', basename: '戊' },
	};
	const files = resolveEntryLinkedFiles(links, fakeResolve(table));
	assert.deepEqual(
		files.map((f) => f.path),
		['甲.md', '乙.md', '丙.md', '丁.md', '戊.md'],
	);
});

test('depends：[[…]] 与 #ioto/depends/N 不进候选，普通交付物链接保留', () => {
	const lines = [
		'- [ ] 任务 depends：[[甲]]、[[乙]] #ioto/depends/2 @[[丙]]',
	];
	assert.deepEqual(collectEntryLinktexts(lines), ['丙']);
});

test('同一 linktext 重复只留一条，跨续行仍能抽出', () => {
	const lines = [
		'- [ ] 任务 @[[甲]] 与 [[甲]]',
		'  续行 @[[乙]]',
		'  再一行 ![[乙]]',
	];
	assert.deepEqual(collectEntryLinktexts(lines), ['甲', '乙']);
});

test('幽灵链接被过滤；按 path 去重；excludePath 命中的路径被排除', () => {
	const links = ['甲', '甲|别名', '乙', '丙'];
	const table = {
		甲: { path: '甲.md', basename: '甲' },
		乙: { path: '乙.md', basename: '乙' },
	};
	const files = resolveEntryLinkedFiles(
		links,
		fakeResolve(table),
		'乙.md',
	);
	assert.deepEqual(
		files.map((f) => ({ path: f.path, linktext: f.linktext })),
		[{ path: '甲.md', linktext: '甲' }],
	);
});

test('无链接 / 全被剔除 → 空数组', () => {
	assert.deepEqual(collectEntryLinktexts(['- [ ] 纯任务文字']), []);
	assert.deepEqual(
		collectEntryLinktexts(['- [ ] 仅依赖 depends：[[甲]]']),
		[],
	);
	assert.deepEqual(resolveEntryLinkedFiles([], () => null), []);
});
