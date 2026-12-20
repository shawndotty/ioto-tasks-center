import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });
const { indexNoteBodies } = await jiti.import(
	'../src/tasks-center/note-body-indexer.ts',
);

function createHarness(options = {}) {
	const files = options.files ?? new Map();
	const cache = options.cache ?? new Map();
	const events = { resolved: [], peeked: [], read: [], bodies: [] };
	return {
		files,
		cache,
		events,
		resolveFile: (path) => files.get(path) ?? null,
		peekBody: (file) => {
			events.peeked.push(file.path);
			return cache.get(file.path) ?? null;
		},
		readBody: async (file) => {
			events.read.push(file.path);
			if (options.failPaths?.includes(file.path)) {
				throw new Error('read failed');
			}
			return options.content?.(file.path) ?? `body:${file.path}`;
		},
	};
}

test('跳过不存在文件与缓存命中不读盘', async () => {
	const files = new Map([
		['a.md', { path: 'a.md' }],
		['b.md', { path: 'b.md' }],
	]);
	const cache = new Map([['b.md', 'cached-b']]);
	const h = createHarness({ files, cache });
	const bodies = await indexNoteBodies({
		paths: ['missing.md', 'a.md', 'b.md'],
		concurrency: 1,
		resolveFile: h.resolveFile,
		peekBody: h.peekBody,
		readBody: h.readBody,
		yieldToMain: async () => {},
		onBody: (path, body) => h.events.bodies.push([path, body]),
	});
	assert.deepEqual(h.events.read, ['a.md']);
	assert.deepEqual([...bodies.keys()], ['a.md', 'b.md']);
	assert.equal(bodies.get('b.md'), 'cached-b');
	assert.deepEqual(h.events.bodies, [
		['a.md', 'body:a.md'],
		['b.md', 'cached-b'],
	]);
});

test('路径去重：同一路径只读一次', async () => {
	const files = new Map([['a.md', { path: 'a.md' }]]);
	const h = createHarness({ files });
	const bodies = await indexNoteBodies({
		paths: ['a.md', 'a.md', 'a.md'],
		resolveFile: h.resolveFile,
		peekBody: h.peekBody,
		readBody: h.readBody,
	});
	assert.deepEqual(h.events.read, ['a.md']);
	assert.equal(bodies.size, 1);
});

test('读失败跳过，不影响其他条目', async () => {
	const files = new Map([
		['bad.md', { path: 'bad.md' }],
		['good.md', { path: 'good.md' }],
	]);
	const h = createHarness({ files, failPaths: ['bad.md'] });
	const bodies = await indexNoteBodies({
		paths: ['bad.md', 'good.md'],
		resolveFile: h.resolveFile,
		peekBody: h.peekBody,
		readBody: h.readBody,
	});
	assert.deepEqual([...bodies.keys()], ['good.md']);
});

test('分块与并发控制：块间让出主线程', async () => {
	const files = new Map();
	const paths = [];
	for (let i = 0; i < 7; i += 1) {
		const path = `n${i}.md`;
		paths.push(path);
		files.set(path, { path });
	}
	const h = createHarness({ files });
	let yields = 0;
	let inFlight = 0;
	let maxInFlight = 0;
	const bodies = await indexNoteBodies({
		paths,
		resolveFile: h.resolveFile,
		peekBody: h.peekBody,
		readBody: async (file) => {
			inFlight += 1;
			maxInFlight = Math.max(maxInFlight, inFlight);
			await new Promise((resolve) => setTimeout(resolve, 1));
			inFlight -= 1;
			return `body:${file.path}`;
		},
		concurrency: 2,
		chunkSize: 3,
		yieldToMain: async () => {
			yields += 1;
		},
	});
	assert.equal(bodies.size, 7);
	assert.equal(yields, 2);
	assert.ok(maxInFlight <= 2);
});

test('取消：开始前取消不读任何文件', async () => {
	const files = new Map([['a.md', { path: 'a.md' }]]);
	const h = createHarness({ files });
	const bodies = await indexNoteBodies({
		paths: ['a.md'],
		resolveFile: h.resolveFile,
		peekBody: h.peekBody,
		readBody: h.readBody,
		isCancelled: () => true,
	});
	assert.equal(bodies.size, 0);
	assert.deepEqual(h.events.read, []);
});

test('取消：读取途中取消后不再回调、不再读下一块', async () => {
	const files = new Map();
	const paths = [];
	for (let i = 0; i < 6; i += 1) {
		const path = `n${i}.md`;
		paths.push(path);
		files.set(path, { path });
	}
	const h = createHarness({ files });
	const reads = [];
	let cancelled = false;
	const bodies = await indexNoteBodies({
		paths,
		resolveFile: h.resolveFile,
		peekBody: h.peekBody,
		readBody: async (file) => {
			reads.push(file.path);
			if (file.path === 'n0.md') {
				cancelled = true; // 第一次读取期间被取消
			}
			return `body:${file.path}`;
		},
		concurrency: 1,
		chunkSize: 2,
		yieldToMain: async () => {
			cancelled = true;
		},
		isCancelled: () => cancelled,
		onBody: (path, body) => h.events.bodies.push([path, body]),
	});
	// 取消后到达的结果不回写，也不再读后续路径
	assert.deepEqual(bodies.size, 0);
	assert.deepEqual(h.events.bodies, []);
	assert.deepEqual(reads, ['n0.md']);
});
