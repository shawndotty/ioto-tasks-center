import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const stubPath = new URL('./stubs/obsidian.mjs', import.meta.url).pathname;
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: { obsidian: stubPath },
});
const { TFile, TFolder } = await import(stubPath);
const { buildProjectNotesSnapshot } = await jiti.import(
	'../src/views/tasks-center/project-notes-snapshot.ts',
);

const ROOTS = {
	tasksRootPath: '3-任务',
	inputRootPath: '1-输入',
	outputRootPath: '2-输出',
	outcomeRootPath: '4-成果',
};

function makeFile(path) {
	const file = new TFile(path);
	file.stat = { mtime: 10, ctime: 5, size: 1 };
	return file;
}

function makeFolder(path, children = []) {
	const folder = new TFolder(path);
	folder.children = children;
	return folder;
}

function createHarness({ files = [], folders = [], frontmatter = {} } = {}) {
	const all = new Map();
	for (const folder of folders) {
		all.set(folder.path, folder);
	}
	for (const file of files) {
		all.set(file.path, file);
	}
	const reads = [];
	const app = {
		vault: {
			getMarkdownFiles: () => files.filter((file) => file.extension === 'md'),
			getAbstractFileByPath: (path) => all.get(path) ?? null,
			cachedRead: async (file) => {
				reads.push(`read:${file.path}`);
				return '';
			},
		},
		metadataCache: {
			getFileCache: (file) => {
				reads.push(`meta:${file.path}`);
				return { frontmatter: frontmatter[file.path] ?? {} };
			},
		},
	};
	return { app, reads };
}

test('三个内容根全缺失：直接返回空快照，不扫库、不读 frontmatter', async () => {
	const stray = makeFile('1-输入/stray.md');
	const { app, reads } = createHarness({
		files: [stray],
		frontmatter: { '1-输入/stray.md': { Project: 'P' } },
	});
	const snapshot = await buildProjectNotesSnapshot({
		app,
		projectName: 'P',
		roots: ROOTS,
		sortMode: 'updated-desc',
	});
	assert.deepEqual(snapshot.sections, {
		input: [],
		output: [],
		outcome: [],
		task: [],
	});
	assert.deepEqual(snapshot.missingRoots, {
		input: '1-输入',
		output: '2-输出',
		outcome: '4-成果',
	});
	assert.deepEqual(reads, []);
});

test('输入 / 输出：只对根内 md 读 frontmatter，Project 命中才进结果', async () => {
	const files = [
		makeFile('5-其他/无关.md'),
		makeFile('1-输入/2026-01-01 A.md'),
		makeFile('1-输入/B.md'),
		makeFile('2-输出/Out.md'),
	];
	const folders = [
		makeFolder('1-输入'),
		makeFolder('2-输出'),
		makeFolder('4-成果'),
	];
	const { app, reads } = createHarness({
		files,
		folders,
		frontmatter: {
			'5-其他/无关.md': { Project: ['P'] },
			'1-输入/2026-01-01 A.md': { Project: ['P'], aliases: ['AliasA'] },
			'1-输入/B.md': { Project: 'Q' },
			'2-输出/Out.md': { Project: 'P' },
		},
	});
	const snapshot = await buildProjectNotesSnapshot({
		app,
		projectName: 'P',
		roots: ROOTS,
		sortMode: 'updated-desc',
	});
	assert.deepEqual(
		snapshot.sections.input.map((entry) => entry.path),
		['1-输入/2026-01-01 A.md'],
	);
	assert.equal(snapshot.sections.input[0].alias, 'AliasA');
	assert.deepEqual(
		snapshot.sections.output.map((entry) => entry.path),
		['2-输出/Out.md'],
	);
	assert.equal(snapshot.missingRoots.task, '3-任务/P');
	assert.deepEqual(reads, [
		'meta:1-输入/2026-01-01 A.md',
		'meta:1-输入/B.md',
		'meta:2-输出/Out.md',
	]);
});

test('成果：只遍历匹配文件夹子树，含嵌套与非 md 附件，不碰其他文件夹', async () => {
	const outcomeRoot = makeFolder('4-成果');
	const matched = makeFolder('4-成果/成果-P');
	const nested = makeFolder('4-成果/成果-P/sub');
	const other = makeFolder('4-成果/其他');
	const extra = makeFolder('4-成果/成果-P-extra');

	const matchedDoc = makeFile('4-成果/成果-P/成品.md');
	const nestedDoc = makeFile('4-成果/成果-P/sub/嵌套.md');
	const attachment = makeFile('4-成果/成果-P/附件.png');
	const otherDoc = makeFile('4-成果/其他/不该读.md');
	const extraDoc = makeFile('4-成果/成果-P-extra/也不该读.md');

	nested.children = [nestedDoc];
	matched.children = [nested, matchedDoc, attachment];
	other.children = [otherDoc];
	extra.children = [extraDoc];
	outcomeRoot.children = [matched, other, extra];

	const files = [matchedDoc, nestedDoc, attachment, otherDoc, extraDoc];
	const folders = [
		makeFolder('1-输入'),
		makeFolder('2-输出'),
		outcomeRoot,
		matched,
		nested,
		other,
		extra,
	];
	const { app, reads } = createHarness({
		files,
		folders,
		frontmatter: {
			'4-成果/成果-P/成品.md': { Project: 'P' },
			'4-成果/成果-P/sub/嵌套.md': { Project: 'P' },
			'4-成果/其他/不该读.md': { Project: 'P' },
			'4-成果/成果-P-extra/也不该读.md': { Project: 'P' },
		},
	});
	const snapshot = await buildProjectNotesSnapshot({
		app,
		projectName: 'P',
		roots: ROOTS,
		sortMode: 'updated-desc',
	});
	assert.deepEqual(
		snapshot.sections.outcome.map((entry) => entry.path),
		[
			'4-成果/成果-P/sub/嵌套.md',
			'4-成果/成果-P/成品.md',
			'4-成果/成果-P/附件.png',
		],
	);
	assert.equal(snapshot.sections.outcome[2].title, '附件.png');
	assert.equal(snapshot.sections.outcome[2].subPath, '4-成果/成果-P/附件.png');
	// 非匹配成果文件夹与附件都不读 frontmatter
	assert.deepEqual(
		reads.slice().sort(),
		[
			'meta:4-成果/成果-P/sub/嵌套.md',
			'meta:4-成果/成果-P/成品.md',
		].sort(),
	);
});
