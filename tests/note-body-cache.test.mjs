import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 插件级正文内存缓存回归测试（[[Plan-20261220-094712]] M3/M4）。
// note-body-cache 只 import type obsidian，运行时无需桩；每个用例用独立模块实例隔离状态。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});

function freshCache() {
	return jiti.import('../src/tasks-center/note-body-cache.ts');
}

function makeFile(path, mtime = 1000, size = 20) {
	return { path, stat: { mtime, ctime: mtime, size } };
}

test('peek：命中返回正文；mtime 或 size 变化即 miss', async () => {
	const { peekNoteBody, rememberNoteBody } = await freshCache();
	const file = makeFile('2-输出/测试/a.md', 1000, 10);
	assert.equal(peekNoteBody(file), null);

	rememberNoteBody(file, 'hello body');
	assert.equal(peekNoteBody(file), 'hello body');

	const mtimeChanged = makeFile(file.path, 1001, 10);
	assert.equal(peekNoteBody(mtimeChanged), null);

	const sizeChanged = makeFile(file.path, 1000, 11);
	assert.equal(peekNoteBody(sizeChanged), null);
});

test('remember 后 dirty 为真；LRU 访问刷新顺序', async () => {
	const {
		peekNoteBody,
		rememberNoteBody,
		isNoteBodyCacheDirty,
		getNoteBodyCacheSize,
	} = await freshCache();
	assert.equal(isNoteBodyCacheDirty(), false);

	const f1 = makeFile('2-输出/测试/lru1.md');
	const f2 = makeFile('2-输出/测试/lru2.md');
	rememberNoteBody(f1, 'aaa');
	rememberNoteBody(f2, 'bbb');
	assert.equal(isNoteBodyCacheDirty(), true);
	assert.equal(getNoteBodyCacheSize(), 2);

	// 访问 f1 使其成为最近使用；随后重复写入 f1 不应新增条目
	assert.equal(peekNoteBody(f1), 'aaa');
	rememberNoteBody(f1, 'aaa-new');
	assert.equal(getNoteBodyCacheSize(), 2);
	assert.equal(peekNoteBody(f1), 'aaa-new');
	assert.equal(peekNoteBody(f2), 'bbb');
});

test('单文件超 256K 不缓存', async () => {
	const { peekNoteBody, rememberNoteBody, isNoteBodyCacheDirty } =
		await freshCache();
	const file = makeFile('2-输出/测试/huge.md');
	const huge = 'x'.repeat(256_001);
	rememberNoteBody(file, huge);
	assert.equal(peekNoteBody(file), null);
	assert.equal(isNoteBodyCacheDirty(), false);

	const exact = 'y'.repeat(256_000);
	rememberNoteBody(file, exact);
	assert.equal(peekNoteBody(file), exact);
});

test('超总量预算按 LRU 淘汰最旧条目', async () => {
	const { peekNoteBody, rememberNoteBody, getNoteBodyCacheSize } =
		await freshCache();
	// 每个 200K，20 个 = 4,000,000；再写 1 个触发淘汰最旧
	const chunk = 'a'.repeat(200_000);
	const files = [];
	for (let i = 0; i < 20; i += 1) {
		const file = makeFile(`2-输出/测试/budget-${i}.md`, 1000 + i, 200_000);
		files.push(file);
		rememberNoteBody(file, chunk);
	}
	assert.equal(getNoteBodyCacheSize(), 20);

	const extra = makeFile('2-输出/测试/budget-extra.md', 5000, 200_000);
	rememberNoteBody(extra, chunk);
	assert.equal(getNoteBodyCacheSize(), 20, '总量仍不超过 4,000,000 字符');
	assert.equal(peekNoteBody(files[0]), null, '最旧条目被淘汰');
	assert.equal(peekNoteBody(extra), chunk);
});

test('空正文可缓存；重复 remember 覆盖旧正文', async () => {
	const { peekNoteBody, rememberNoteBody, getNoteBodyCacheSize } =
		await freshCache();
	const file = makeFile('2-输出/测试/empty.md', 1000, 0);
	rememberNoteBody(file, '');
	assert.equal(peekNoteBody(file), '');
	assert.equal(getNoteBodyCacheSize(), 1);

	rememberNoteBody(file, 'v2');
	assert.equal(peekNoteBody(file), 'v2');
	assert.equal(getNoteBodyCacheSize(), 1);
});

test('serialize：dirty 归零，返回版本与条目；支持路径过滤', async () => {
	const { rememberNoteBody, serializeNoteBodyCache, isNoteBodyCacheDirty } =
		await freshCache();
	const kept = makeFile('2-输出/测试/s1.md', 1111, 5);
	const dropped = makeFile('1-输入/测试/s2.md', 2222, 5);
	rememberNoteBody(kept, 'keep');
	rememberNoteBody(dropped, 'drop');
	assert.equal(isNoteBodyCacheDirty(), true);

	const payload = serializeNoteBodyCache((path) =>
		path.startsWith('2-输出/'),
	);
	assert.equal(payload.version, 1);
	assert.equal(typeof payload.savedAt, 'number');
	assert.deepEqual(payload.entries, [
		['2-输出/测试/s1.md', { mtime: 1111, size: 5, body: 'keep' }],
	]);
	assert.equal(isNoteBodyCacheDirty(), false, 'serialize 后脏位归零');
});

test('serialize：超 maxChars 截断', async () => {
	const { rememberNoteBody, serializeNoteBodyCache } = await freshCache();
	rememberNoteBody(makeFile('2-输出/测试/t1.md', 1, 10), 'aaaa');
	rememberNoteBody(makeFile('2-输出/测试/t2.md', 2, 10), 'bbbb');
	const payload = serializeNoteBodyCache(() => true, 4);
	assert.equal(payload.entries.length, 1);
	assert.equal(payload.entries[0][0], '2-输出/测试/t2.md', '截断时保留较新条目');
});

test('hydrate：版本不符 / 结构非法整表作废', async () => {
	const { hydrateNoteBodyCache, getNoteBodyCacheSize } = await freshCache();
	assert.equal(hydrateNoteBodyCache(null), 0);
	assert.equal(
		hydrateNoteBodyCache({
			version: 999,
			savedAt: 0,
			entries: [['a.md', { mtime: 1, size: 1, body: 'x' }]],
		}),
		0,
	);
	assert.equal(
		hydrateNoteBodyCache({ version: 1, savedAt: 0, entries: 'bad' }),
		0,
	);
	assert.equal(getNoteBodyCacheSize(), 0);
});

test('hydrate：单条脏跳过，正常回填后 peek 命中且 dirty 归零', async () => {
	const { hydrateNoteBodyCache, peekNoteBody, isNoteBodyCacheDirty } =
		await freshCache();
	const payload = {
		version: 1,
		savedAt: 123,
		entries: [
			['2-输出/测试/h1.md', { mtime: 10, size: 3, body: 'abc' }],
			['2-输出/测试/bad.md', { mtime: 10, size: 3 }],
			['2-输出/测试/h2.md', { mtime: 20, size: 3, body: 'def' }],
		],
	};
	assert.equal(hydrateNoteBodyCache(payload), 2);
	assert.equal(isNoteBodyCacheDirty(), false);
	assert.equal(peekNoteBody(makeFile('2-输出/测试/h1.md', 10, 3)), 'abc');
	assert.equal(peekNoteBody(makeFile('2-输出/测试/h2.md', 20, 3)), 'def');
	assert.equal(peekNoteBody(makeFile('2-输出/测试/h1.md', 11, 3)), null);
});

test('hydrate：单文件超限跳过、超总量预算裁剪', async () => {
	const { hydrateNoteBodyCache, peekNoteBody, getNoteBodyCacheSize } =
		await freshCache();
	const big = 'x'.repeat(256_001);
	const chunk = 'a'.repeat(200_000);
	const entries = [['2-输出/测试/oversize.md', { mtime: 1, size: 256_001, body: big }]];
	for (let i = 0; i < 21; i += 1) {
		entries.push([
			`2-输出/测试/hb-${i}.md`,
			{ mtime: 1000 + i, size: 200_000, body: chunk },
		]);
	}
	const loaded = hydrateNoteBodyCache({ version: 1, savedAt: 0, entries });
	assert.equal(loaded, 20, '超总量预算只保留 20 条');
	assert.equal(getNoteBodyCacheSize(), 20);
	assert.equal(peekNoteBody(makeFile('2-输出/测试/oversize.md', 1, 256_001)), null);
});
