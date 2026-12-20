import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });
const {
	buildProjectTaskEntries,
	collectProjectMetadataEntries,
	collectProjectOutcomeEntries,
	isHiddenVaultPath,
	matchesProject,
	readProjectValues,
	resolveOutcomeFolderNames,
} = await jiti.import('../src/tasks-center/project-notes-index.ts');

test('Project 属性解析：字符串 / 数组 / 空白 / 数字 / 空值', () => {
	assert.deepEqual(readProjectValues('  IOTO  '), ['IOTO']);
	assert.deepEqual(readProjectValues(['A', 'B']), ['A', 'B']);
	assert.deepEqual(readProjectValues([' A ', '', null, 'B']), ['A', 'B']);
	assert.deepEqual(readProjectValues(['A', ['B', ['C']]]), ['A', 'B', 'C']);
	assert.deepEqual(readProjectValues(42), ['42']);
	assert.deepEqual(readProjectValues('   '), []);
	assert.deepEqual(readProjectValues([]), []);
	assert.deepEqual(readProjectValues(null), []);
	assert.deepEqual(readProjectValues(undefined), []);
	assert.deepEqual(readProjectValues({ a: 'A' }), []);
	assert.deepEqual(readProjectValues(Number.NaN), []);
});

test('项目匹配：多值任一命中，trim 精确且大小写敏感', () => {
	assert.equal(matchesProject('IOTO Task Center', 'IOTO Task Center'), true);
	assert.equal(matchesProject(['Other', 'IOTO Task Center'], 'IOTO Task Center'), true);
	assert.equal(matchesProject(['  IOTO Task Center  '], 'IOTO Task Center'), true);
	assert.equal(matchesProject(['Other'], 'IOTO Task Center'), false);
	assert.equal(matchesProject(['ioto task center'], 'IOTO Task Center'), false);
	assert.equal(matchesProject(['IOTO Task Center'], '   '), false);
	assert.equal(matchesProject(undefined, 'IOTO Task Center'), false);
	assert.equal(matchesProject([], 'IOTO Task Center'), false);
});

test('隐藏路径判断：任一段以点开头即隐藏', () => {
	assert.equal(isHiddenVaultPath('.trash/a.md'), true);
	assert.equal(isHiddenVaultPath('1-输入/.hidden/a.md'), true);
	assert.equal(isHiddenVaultPath('1-输入/2026-01-01 正常.md'), false);
	assert.equal(isHiddenVaultPath('1-输入/v1.2/a.md'), false);
});

test('输入 / 输出收集：根内、非隐藏、Project 命中、按路径排序', () => {
	const files = [
		{
			path: '1-输入/sub/B.md',
			title: 'B',
			projectRaw: 'IOTO Task Center',
		},
		{
			path: '1-输入/2026-01-01 A.md',
			title: '2026-01-01 A',
			projectRaw: ['Other', 'IOTO Task Center'],
		},
		{
			path: '1-输入2/C.md',
			title: 'C',
			projectRaw: ['IOTO Task Center'],
		},
		{
			path: '1-输入/.hidden/D.md',
			title: 'D',
			projectRaw: ['IOTO Task Center'],
		},
		{
			path: '1-输入/E.md',
			title: 'E',
			projectRaw: ['Other'],
		},
		{
			path: '1-输入/F.md',
			title: 'F',
		},
		{
			path: '2-输出/G.md',
			title: 'G',
			projectRaw: ['IOTO Task Center'],
		},
	];

	const entries = collectProjectMetadataEntries(files, {
		rootPath: '1-输入',
		projectName: 'IOTO Task Center',
	});
	assert.deepEqual(
		entries.map((entry) => entry.path),
		['1-输入/2026-01-01 A.md', '1-输入/sub/B.md'],
	);
	assert.ok(entries.every((entry) => entry.kind === 'note'));
	assert.deepEqual(
		entries.map((entry) => entry.subPath),
		['1-输入/2026-01-01 A', '1-输入/sub/B'],
	);
	assert.deepEqual(
		entries.map((entry) => entry.title),
		['2026-01-01 A', 'B'],
	);
});

test('输入 / 输出收集：重复路径去重', () => {
	const descriptor = {
		path: '2-输出/sub/dup.md',
		title: 'dup',
		projectRaw: ['P'],
	};
	const entries = collectProjectMetadataEntries([descriptor, descriptor], {
		rootPath: '2-输出',
		projectName: 'P',
	});
	assert.equal(entries.length, 1);
});

test('成果文件夹匹配：exact 优先于 suffix', () => {
	assert.deepEqual(
		resolveOutcomeFolderNames(
			['Other', '旧-IOTO Task Center', 'IOTO Task Center'],
			'IOTO Task Center',
		),
		['IOTO Task Center'],
	);
});

test('成果文件夹匹配：仅 suffix 命中时全部收录', () => {
	assert.deepEqual(
		resolveOutcomeFolderNames(
			['旧-IOTO Task Center', '更旧-IOTO Task Center', 'Other'],
			'IOTO Task Center',
		),
		['旧-IOTO Task Center', '更旧-IOTO Task Center'],
	);
});

test('成果文件夹匹配：无命中与连字符项目名边界', () => {
	assert.deepEqual(resolveOutcomeFolderNames(['Other'], 'IOTO Task Center'), []);
	assert.deepEqual(resolveOutcomeFolderNames([], 'P'), []);
	assert.deepEqual(resolveOutcomeFolderNames(['old-P'], '   '), []);
	// 项目名自身含连字符
	assert.deepEqual(
		resolveOutcomeFolderNames(['Text-Popup', '旧-Text-Popup'], 'Text-Popup'),
		['Text-Popup'],
	);
	assert.deepEqual(
		resolveOutcomeFolderNames(['旧-Text-Popup'], 'Text-Popup'),
		['旧-Text-Popup'],
	);
	// foo 不误匹配 my-foo-bar / 仅连字符前缀的 -foo
	assert.deepEqual(resolveOutcomeFolderNames(['my-foo-bar'], 'foo'), []);
	assert.deepEqual(resolveOutcomeFolderNames(['-foo'], 'foo'), []);
});

test('成果文件收集：递归、非 md 保留扩展名、隐藏过滤、排序', () => {
	const files = [
		{ path: '4-成果/P/sub/deep/c.md', title: 'c' },
		{ path: '4-成果/P/img.png', title: 'img.png' },
		{ path: '4-成果/P/a.md', title: 'a' },
		{ path: '4-成果/P/sub/b.md', title: 'b' },
		{ path: '4-成果/P/.hidden/h.md', title: 'h' },
		{ path: '4-成果/Q/x.md', title: 'x' },
		{ path: '4-成果/P2/y.md', title: 'y' },
	];

	const entries = collectProjectOutcomeEntries(files, {
		outcomeRootPath: '4-成果',
		projectName: 'P',
		folderNames: ['P', 'Q'],
	});
	assert.deepEqual(
		entries.map((entry) => entry.path),
		[
			'4-成果/P/a.md',
			'4-成果/P/img.png',
			'4-成果/P/sub/b.md',
			'4-成果/P/sub/deep/c.md',
		],
	);
	assert.deepEqual(
		entries.map((entry) => entry.title),
		['a', 'img.png', 'b', 'c'],
	);
	assert.ok(entries.every((entry) => entry.kind === 'note'));
});

test('成果文件收集：多文件夹去重与无匹配空结果', () => {
	const files = [
		{ path: '4-成果/旧-P/a.md', title: 'a' },
		{ path: '4-成果/旧-P/a.md', title: 'a' },
		{ path: '4-成果/旧2-P/b.md', title: 'b' },
	];
	const entries = collectProjectOutcomeEntries(files, {
		outcomeRootPath: '4-成果',
		projectName: 'P',
		folderNames: ['旧-P', '旧2-P', 'Other'],
	});
	assert.deepEqual(
		entries.map((entry) => entry.path),
		['4-成果/旧-P/a.md', '4-成果/旧2-P/b.md'],
	);

	assert.deepEqual(
		collectProjectOutcomeEntries(files, {
			outcomeRootPath: '4-成果',
			projectName: 'P',
			folderNames: ['Other'],
		}),
		[],
	);
});

test('任务条目转换：kind 为 task，subPath 去 .md，保持传入顺序', () => {
	const entries = buildProjectTaskEntries([
		{ path: '3-任务/P/T2.md', basename: 'T2' },
		{ path: '3-任务/P/T1.md', basename: 'T1' },
	]);
	assert.deepEqual(entries, [
		{
			path: '3-任务/P/T2.md',
			title: 'T2',
			subPath: '3-任务/P/T2',
			kind: 'task',
		},
		{
			path: '3-任务/P/T1.md',
			title: 'T1',
			subPath: '3-任务/P/T1',
			kind: 'task',
		},
	]);
});

test('描述符别名：输入 / 输出 / 成果条目透传 alias，未提供时不写键', () => {
	const withAlias = { path: '1-输入/2026-01-01 A.md', title: '2026-01-01 A', projectRaw: ['P'], alias: '有别名' };
	const withoutAlias = { path: '1-输入/B.md', title: 'B', projectRaw: ['P'] };
	const entries = collectProjectMetadataEntries([withAlias, withoutAlias], {
		rootPath: '1-输入',
		projectName: 'P',
	});
	assert.equal(entries[0].alias, '有别名');
	assert.equal(entries[0].title, '2026-01-01 A');
	assert.equal(Object.hasOwn(entries[1], 'alias'), false);

	const outcomeEntries = collectProjectOutcomeEntries(
		[
			{ path: '4-成果/P/a.md', title: 'a', alias: '成果别名' },
			{ path: '4-成果/P/img.png', title: 'img.png' },
		],
		{ outcomeRootPath: '4-成果', projectName: 'P', folderNames: ['P'] },
	);
	assert.equal(outcomeEntries[0].alias, '成果别名');
	assert.equal(Object.hasOwn(outcomeEntries[1], 'alias'), false);
});

test('任务条目别名映射：命中附加 alias，未命中 / 不传时无 alias 键', () => {
	const tasks = [
		{ path: '3-任务/P/T1.md', basename: 'T1' },
		{ path: '3-任务/P/T2.md', basename: 'T2' },
	];
	const aliasByPath = new Map([['3-任务/P/T1.md', '任务别名']]);
	const entries = buildProjectTaskEntries(tasks, aliasByPath);
	assert.equal(entries[0].alias, '任务别名');
	assert.equal(entries[0].title, 'T1');
	assert.equal(Object.hasOwn(entries[1], 'alias'), false);

	const legacy = buildProjectTaskEntries(tasks);
	assert.equal(Object.hasOwn(legacy[0], 'alias'), false);
});

test('时间字段透传：描述符带 mtime/ctime 时条目带出，未提供时不写键', () => {
	const withTime = {
		path: '1-输入/2026-01-01 A.md',
		title: '2026-01-01 A',
		projectRaw: ['P'],
		mtime: 123,
		ctime: 45,
	};
	const withoutTime = { path: '1-输入/B.md', title: 'B', projectRaw: ['P'] };
	const entries = collectProjectMetadataEntries([withTime, withoutTime], {
		rootPath: '1-输入',
		projectName: 'P',
	});
	assert.equal(entries[0].mtime, 123);
	assert.equal(entries[0].ctime, 45);
	assert.equal(Object.hasOwn(entries[1], 'mtime'), false);
	assert.equal(Object.hasOwn(entries[1], 'ctime'), false);

	const outcomeEntries = collectProjectOutcomeEntries(
		[
			{ path: '4-成果/P/a.md', title: 'a', mtime: 0, ctime: 0 },
			{ path: '4-成果/P/img.png', title: 'img.png' },
		],
		{ outcomeRootPath: '4-成果', projectName: 'P', folderNames: ['P'] },
	);
	assert.equal(outcomeEntries[0].mtime, 0);
	assert.equal(outcomeEntries[0].ctime, 0);
	assert.equal(Object.hasOwn(outcomeEntries[1], 'mtime'), false);
});

test('任务条目时间透传：带时间时带出（含 0），最小对象不写键', () => {
	const tasks = [
		{ path: '3-任务/P/T1.md', basename: 'T1', mtime: 200, ctime: 0 },
		{ path: '3-任务/P/T2.md', basename: 'T2' },
	];
	const entries = buildProjectTaskEntries(tasks);
	assert.equal(entries[0].mtime, 200);
	assert.equal(entries[0].ctime, 0);
	assert.equal(Object.hasOwn(entries[1], 'mtime'), false);
	assert.equal(Object.hasOwn(entries[1], 'ctime'), false);
});
