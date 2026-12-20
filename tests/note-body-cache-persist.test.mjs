import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 正文缓存持久化层纯函数回归测试（[[Plan-20261220-094712]] M4）。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});
const {
	isPersistedNoteBodyCacheEntry,
	getNoteBodyCachePath,
	NOTE_BODY_CACHE_FILE_NAME,
} = await jiti.import('../src/tasks-center/note-body-cache-persist.ts');

test('isPersistedNoteBodyCacheEntry：合法条目通过', () => {
	assert.equal(
		isPersistedNoteBodyCacheEntry([
			'2-输出/测试/a.md',
			{ mtime: 1000, size: 12, body: 'hello' },
		]),
		true,
	);
	assert.equal(
		isPersistedNoteBodyCacheEntry(['a.md', { mtime: 0, size: 0, body: '' }]),
		true,
	);
});

test('isPersistedNoteBodyCacheEntry：缺字段 / 类型错 / 二元组长度错均拒绝', () => {
	assert.equal(isPersistedNoteBodyCacheEntry(null), false);
	assert.equal(isPersistedNoteBodyCacheEntry('a.md'), false);
	assert.equal(isPersistedNoteBodyCacheEntry(['a.md']), false);
	assert.equal(
		isPersistedNoteBodyCacheEntry([
			'a.md',
			{ mtime: 1, size: 1, body: 'x' },
			'extra',
		]),
		false,
	);
	assert.equal(isPersistedNoteBodyCacheEntry([123, { mtime: 1, size: 1, body: 'x' }]), false);
	assert.equal(isPersistedNoteBodyCacheEntry(['a.md', null]), false);
	assert.equal(isPersistedNoteBodyCacheEntry(['a.md', { size: 1, body: 'x' }]), false);
	assert.equal(
		isPersistedNoteBodyCacheEntry(['a.md', { mtime: 1, body: 'x' }]),
		false,
	);
	assert.equal(
		isPersistedNoteBodyCacheEntry(['a.md', { mtime: '1', size: 1, body: 'x' }]),
		false,
	);
	assert.equal(
		isPersistedNoteBodyCacheEntry(['a.md', { mtime: 1, size: 1, body: 2 }]),
		false,
	);
});

test('getNoteBodyCachePath：去尾斜杠后拼接文件名', () => {
	assert.equal(NOTE_BODY_CACHE_FILE_NAME, 'note-body-cache.json');
	assert.equal(
		getNoteBodyCachePath('.obsidian/plugins/ioto-tasks-center'),
		'.obsidian/plugins/ioto-tasks-center/note-body-cache.json',
	);
	assert.equal(
		getNoteBodyCachePath('.obsidian/plugins/ioto-tasks-center///'),
		'.obsidian/plugins/ioto-tasks-center/note-body-cache.json',
	);
});
