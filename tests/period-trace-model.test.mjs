import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 时段轨迹纯模型单测（[[Plan-20261225-223738]] §5.1）。
const jiti = createJiti(import.meta.url, { moduleCache: false });
const {
	DEFAULT_PERIOD_TRACE_FILTER,
	PERIOD_TRACE_CATEGORIES,
	PERIOD_TRACE_PRESET_KEYS,
	applyPeriodTraceField,
	buildPeriodTraceProjectCard,
	buildPeriodTraceSnapshot,
	classifyOutlinkPaths,
	collapseOutOfBounds,
	decodePeriodTraceFilter,
	encodePeriodTraceFilter,
	collectInBoundsLinkPaths,
	compareByActivityDesc,
	excludeTechnicalOutlinks,
	pickPeriodTraceDefaultCategory,
	prunePeriodTraceDrill,
	resolvePeriodTraceBounds,
	resolvePeriodTraceLinkCategory,
	sortPeriodTraceProjects,
	splitPeriodTraceLinks,
	timeByField,
} = await jiti.import('../src/tasks-center/period-trace-model.ts');
const {
	DEFAULT_PERIOD_TRACE_DRILL,
	encodePeriodTraceState,
	mergePeriodTraceViewState,
	parsePeriodTraceViewState,
} = await jiti.import('../src/views/period-trace/constants.ts');

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date(2026, 11, 25, 15, 0, 0).getTime(); // 2026-12-25（周五）15:00
const IN = NOW - DAY_MS;
const OUT = NOW - 60 * DAY_MS;

const ROOTS = {
	tasksRootPath: '3-任务',
	inputRootPath: '1-输入',
	outputRootPath: '2-输出',
	outcomeRootPath: '4-成果',
};

function note(path, { time = IN, title, kind = 'note', alias } = {}) {
	const name = path.split('/').pop().replace(/\.md$/, '');
	return {
		path,
		title: title ?? name,
		subPath: path.replace(/\.md$/i, ''),
		mtime: time,
		ctime: time,
		kind,
		...(alias ? { alias } : {}),
	};
}

function task(path, projectName, { time = IN, taskType = 'normal' } = {}) {
	const name = path.split('/').pop().replace(/\.md$/, '');
	return {
		path,
		title: name,
		projectName,
		taskType,
		mtime: time,
		ctime: time,
	};
}

test('5 档预设边界：today 精确当日、calendar-week 周一起、two-weeks 14 天、month 30 天', () => {
	assert.deepEqual(PERIOD_TRACE_PRESET_KEYS, [
		'updated-today',
		'updated-calendar-week',
		'updated-two-weeks',
		'updated-month',
	]);

	const today = resolvePeriodTraceBounds(
		{ kind: 'preset', value: 'updated-today' },
		NOW,
	);
	assert.equal(today.field, 'updated');
	assert.equal(today.startMs, new Date(2026, 11, 25).getTime());
	assert.equal(today.endMs, new Date(2026, 11, 26).getTime() - 1);

	const week = resolvePeriodTraceBounds(
		{ kind: 'preset', value: 'updated-calendar-week' },
		NOW,
	);
	assert.equal(week.startMs, new Date(2026, 11, 21).getTime());
	assert.equal(week.endMs, undefined);

	const twoWeeks = resolvePeriodTraceBounds(DEFAULT_PERIOD_TRACE_FILTER, NOW);
	assert.equal(twoWeeks.startMs, NOW - 14 * DAY_MS);
	assert.equal(twoWeeks.endMs, undefined);

	const month = resolvePeriodTraceBounds(
		{ kind: 'preset', value: 'updated-month' },
		NOW,
	);
	assert.equal(month.startMs, NOW - 30 * DAY_MS);
});

test('自定义校验与脏值回落：非法日期、顺序倒置、双端空回落最近两周', () => {
	for (const value of [
		undefined,
		null,
		42,
		'none',
		'preset:updated-week',
		'preset:nope',
		'custom:created::',
		'custom:created:2026-02-30:',
		'custom:updated:2026-12-25:2026-12-01',
	]) {
		assert.deepEqual(decodePeriodTraceFilter(value), DEFAULT_PERIOD_TRACE_FILTER);
	}

	const custom = {
		kind: 'custom',
		field: 'created',
		start: '2026-12-01',
		end: '2026-12-25',
	};
	assert.deepEqual(
		decodePeriodTraceFilter(encodePeriodTraceFilter(custom)),
		custom,
	);
	const bounds = resolvePeriodTraceBounds(custom, NOW);
	assert.equal(bounds.field, 'created');
	assert.equal(bounds.startMs, new Date(2026, 11, 1).getTime());
	assert.equal(bounds.endMs, new Date(2026, 11, 26).getTime() - 1);
});

test('预设字段覆盖：created 映射 created-* 预设键，编解码往返一致', () => {
	const created = { kind: 'preset', value: 'updated-two-weeks', field: 'created' };
	assert.equal(encodePeriodTraceFilter(created), 'preset:created-two-weeks');
	assert.deepEqual(decodePeriodTraceFilter('preset:created-two-weeks'), created);

	for (const [preset, encoded] of [
		['updated-today', 'preset:created-today'],
		['updated-calendar-week', 'preset:created-calendar-week'],
		['updated-two-weeks', 'preset:created-two-weeks'],
		['updated-month', 'preset:created-month'],
	]) {
		const filter = { kind: 'preset', value: preset, field: 'created' };
		assert.equal(encodePeriodTraceFilter(filter), encoded);
		assert.deepEqual(decodePeriodTraceFilter(encoded), filter);
	}

	// 旧状态兼容：无 field 的 updated-* 解码结果不携带多余 field 键。
	assert.deepEqual(decodePeriodTraceFilter('preset:updated-two-weeks'), {
		kind: 'preset',
		value: 'updated-two-weeks',
	});
	assert.equal(
		Object.prototype.hasOwnProperty.call(
			decodePeriodTraceFilter('preset:updated-two-weeks'),
			'field',
		),
		false,
	);
	// 非项目轨迹预设继续回落默认「最近两周」。
	for (const bad of ['preset:created-week', 'preset:created-calendar-month']) {
		assert.deepEqual(decodePeriodTraceFilter(bad), DEFAULT_PERIOD_TRACE_FILTER);
	}
});

test('预设字段覆盖：resolvePeriodTraceBounds 返回 created 字段且起止边界不变', () => {
	const plain = resolvePeriodTraceBounds(
		{ kind: 'preset', value: 'updated-calendar-week' },
		NOW,
	);
	const created = resolvePeriodTraceBounds(
		{ kind: 'preset', value: 'updated-calendar-week', field: 'created' },
		NOW,
	);
	assert.equal(plain.field, 'updated');
	assert.equal(created.field, 'created');
	assert.equal(created.startMs, plain.startMs);
	assert.equal(created.endMs, plain.endMs);
	assert.equal(created.endMs, undefined);
});

test('applyPeriodTraceField：预设保留预设并覆盖字段，自定义只替换字段', () => {
	assert.deepEqual(
		applyPeriodTraceField({ kind: 'preset', value: 'updated-two-weeks' }, 'created'),
		{ kind: 'preset', value: 'updated-two-weeks', field: 'created' },
	);
	const back = applyPeriodTraceField(
		{ kind: 'preset', value: 'updated-two-weeks', field: 'created' },
		'updated',
	);
	assert.deepEqual(back, { kind: 'preset', value: 'updated-two-weeks' });
	assert.equal(Object.prototype.hasOwnProperty.call(back, 'field'), false);

	const custom = { kind: 'custom', field: 'updated', start: '2026-12-01', end: '' };
	assert.deepEqual(applyPeriodTraceField(custom, 'created'), {
		kind: 'custom',
		field: 'created',
		start: '2026-12-01',
		end: '',
	});
	assert.deepEqual(applyPeriodTraceField(custom, 'updated'), custom);
});

test('并集命中：任务在窗口内 / 产出在窗口内 / 两者皆外', () => {
	const bounds = resolvePeriodTraceBounds(DEFAULT_PERIOD_TRACE_FILTER, NOW);
	const tasks = [
		task('3-任务/P/任务A.md', 'P', { time: IN }),
		task('3-任务/P/任务B.md', 'P', { time: OUT }),
		task('3-任务/P/任务C.md', 'P', { time: OUT }),
	];
	const notes = {
		'4-成果/P/Report-B.md': note('4-成果/P/Report-B.md', { time: IN }),
		'4-成果/P/Report-C.md': note('4-成果/P/Report-C.md', { time: OUT }),
	};
	const resolvedLinks = {
		'3-任务/P/任务B.md': { '4-成果/P/Report-B.md': 1 },
		'3-任务/P/任务C.md': { '4-成果/P/Report-C.md': 1 },
	};
	const snapshot = buildPeriodTraceSnapshot({
		bounds,
		projects: ['P'],
		tasks,
		resolvedLinks,
		notes,
		roots: ROOTS,
	});

	assert.equal(snapshot.projects.length, 1);
	const byPath = new Map(snapshot.projects[0].tasks.map((t) => [t.path, t]));
	assert.equal(byPath.size, 2);
	assert.equal(byPath.get('3-任务/P/任务A.md').taskInBounds, true);
	assert.equal(byPath.get('3-任务/P/任务B.md').taskInBounds, false);
	assert.equal(byPath.get('3-任务/P/任务B.md').inBoundsCount, 1);
	assert.equal(byPath.get('3-任务/P/任务B.md').outOfBoundsCount, 0);
	assert.equal(snapshot.summary.taskCount, 2);
	assert.equal(snapshot.summary.outcome, 1);
	assert.equal(snapshot.summary.linkCount, 1);
	assert.equal(byPath.has('3-任务/P/任务C.md'), false);
});

test('字段切换：created / updated 在任务与关联两处均按 bounds.field 取值', () => {
	const custom = {
		kind: 'custom',
		field: 'created',
		start: '2026-12-01',
		end: '2026-12-25',
	};
	const bounds = resolvePeriodTraceBounds(custom, NOW);
	const createNote = note('4-成果/P/新.md', { time: IN });
	const oldNote = note('4-成果/P/旧.md', { time: IN });
	oldNote.ctime = OUT;
	oldNote.mtime = OUT;

	const t = task('3-任务/P/T.md', 'P', { time: IN });
	t.ctime = OUT; // created 窗口外，但关联在窗口内 → 并集保留
	const snapshot = buildPeriodTraceSnapshot({
		bounds,
		projects: ['P'],
		tasks: [t],
		resolvedLinks: {
			'3-任务/P/T.md': {
				'4-成果/P/新.md': 1,
				'4-成果/P/旧.md': 1,
			},
		},
		notes: {
			'4-成果/P/新.md': createNote,
			'4-成果/P/旧.md': oldNote,
		},
		roots: ROOTS,
	});
	assert.equal(snapshot.field, 'created');
	assert.equal(snapshot.projects[0].tasks[0].taskInBounds, false);
	assert.equal(snapshot.projects[0].tasks[0].inBoundsCount, 1);
	assert.equal(snapshot.projects[0].tasks[0].outOfBoundsCount, 1);
	assert.equal(snapshot.summary.outcome, 1);
});

test('关联分类与去重：三类根 + 「其他」排除 tasksRootPath，重复引用只算一次', () => {
	const paths = {
		'1-输入/A.md': 1,
		'2-输出/B.md': 1,
		'4-成果/C.md': 1,
		'0-辅助/D.md': 1,
		'3-任务/P/UpTask.md': 1,
		'3-任务/P/任务B.md': 1,
	};
	const classified = classifyOutlinkPaths(paths, ROOTS);
	assert.deepEqual(classified.input, ['1-输入/A.md']);
	assert.deepEqual(classified.output, ['2-输出/B.md']);
	assert.deepEqual(classified.outcome, ['4-成果/C.md']);
	assert.deepEqual(classified.other, ['0-辅助/D.md']);
	assert.equal(
		PERIOD_TRACE_CATEGORIES.reduce((n, key) => n + classified[key].length, 0),
		4,
	);
});

test('时段外折叠与计数一致；展开后总数 = 去重后全部关联数', () => {
	const bounds = resolvePeriodTraceBounds(DEFAULT_PERIOD_TRACE_FILTER, NOW);
	const noteIn = note('4-成果/P/In.md', { time: IN });
	const noteOut = note('4-成果/P/Out.md', { time: OUT });
	const snapshot = buildPeriodTraceSnapshot({
		bounds,
		projects: ['P'],
		tasks: [task('3-任务/P/T.md', 'P', { time: OUT })],
		resolvedLinks: {
			'3-任务/P/T.md': {
				'4-成果/P/In.md': 2,
				'4-成果/P/Out.md': 1,
			},
		},
		notes: {
			'4-成果/P/In.md': noteIn,
			'4-成果/P/Out.md': noteOut,
		},
		roots: ROOTS,
	});
	const node = snapshot.projects[0].tasks[0];
	assert.equal(node.inBoundsCount, 1);
	assert.equal(node.outOfBoundsCount, 1);
	assert.equal(node.links.outcome.length, 2);
	assert.equal(collapseOutOfBounds(node.links.outcome, false).length, 1);
	assert.equal(collapseOutOfBounds(node.links.outcome, true).length, 2);
});

test('项目排序与摘要；隐藏项目不出现', () => {
	const bounds = resolvePeriodTraceBounds(DEFAULT_PERIOD_TRACE_FILTER, NOW);
	const notes = {
		'4-成果/A/1.md': note('4-成果/A/1.md', { time: IN }),
		'4-成果/B/1.md': note('4-成果/B/1.md', { time: IN }),
		'4-成果/B/2.md': note('4-成果/B/2.md', { time: IN }),
		'4-成果/H/1.md': note('4-成果/H/1.md', { time: IN }),
	};
	const tasks = [
		task('3-任务/A/T.md', 'A', { time: IN }),
		task('3-任务/B/T.md', 'B', { time: OUT }),
		task('3-任务/H/T.md', 'H', { time: IN }),
	];
	const resolvedLinks = {
		'3-任务/A/T.md': { '4-成果/A/1.md': 1 },
		'3-任务/B/T.md': { '4-成果/B/1.md': 1, '4-成果/B/2.md': 1 },
		'3-任务/H/T.md': { '4-成果/H/1.md': 1 },
	};
	const snapshot = buildPeriodTraceSnapshot({
		bounds,
		projects: ['A', 'B', 'H'],
		tasks,
		resolvedLinks,
		notes,
		roots: ROOTS,
		hiddenProjectNames: ['H'],
	});
	assert.deepEqual(
		snapshot.projects.map((p) => p.name),
		['B', 'A'],
	);
	const sum = PERIOD_TRACE_CATEGORIES.reduce(
		(n, key) => n + snapshot.summary[key],
		0,
	);
	assert.equal(sum, snapshot.summary.linkCount);
	assert.equal(
		sum,
		snapshot.projects.reduce((n, p) => n + p.inBoundsLinkCount, 0),
	);
	assert.equal(snapshot.summary.projectCount, 2);
	assert.equal(snapshot.summary.taskCount, 2);

	const unsorted = [...snapshot.projects].reverse();
	assert.deepEqual(
		sortPeriodTraceProjects(unsorted).map((p) => p.name),
		['B', 'A'],
	);
});

test('本库量级烟测：128 任务 × 400 关联在百毫秒内完成', () => {
	const bounds = resolvePeriodTraceBounds(DEFAULT_PERIOD_TRACE_FILTER, NOW);
	const projects = Array.from({ length: 16 }, (_, i) => `P${i}`);
	const tasks = [];
	const resolvedLinks = {};
	const notes = {};
	for (let i = 0; i < 128; i += 1) {
		const projectName = projects[i % projects.length];
		const path = `3-任务/${projectName}/T${i}.md`;
		tasks.push(task(path, projectName, { time: i % 2 === 0 ? IN : OUT }));
		const links = {};
		for (let j = 0; j < 4; j += 1) {
			const notePath = `4-成果/${projectName}/N${i}-${j}.md`;
			links[notePath] = 1;
			notes[notePath] = note(notePath, { time: j === 0 ? IN : OUT });
		}
		resolvedLinks[path] = links;
	}
	// 额外 400 条无关关联笔记元数据，模拟 vault 规模
	for (let k = 0; k < 400; k += 1) {
		const p = `1-输入/X/N${k}.md`;
		notes[p] = note(p, { time: OUT });
	}
	const started = Date.now();
	const snapshot = buildPeriodTraceSnapshot({
		bounds,
		projects,
		tasks,
		resolvedLinks,
		notes,
		roots: ROOTS,
	});
	assert.ok(Date.now() - started < 100);
	assert.equal(snapshot.summary.projectCount, 16);
	assert.equal(snapshot.summary.taskCount, 128);
	assert.equal(snapshot.summary.outcome, 128);
});

test('项目卡四类去重：同路径被同项目两个任务引用只计 1，且只统计时段内', () => {
	const bounds = resolvePeriodTraceBounds(DEFAULT_PERIOD_TRACE_FILTER, NOW);
	const shared = '4-成果/P/共享.md';
	const inOnly = '2-输出/P/时段内.md';
	const outOnly = '4-成果/P/时段外.md';
	const notes = {
		[shared]: note(shared, { time: IN }),
		[inOnly]: note(inOnly, { time: IN }),
		[outOnly]: note(outOnly, { time: OUT }),
	};
	const snapshot = buildPeriodTraceSnapshot({
		bounds,
		projects: ['P'],
		tasks: [
			task('3-任务/P/A.md', 'P', { time: IN }),
			task('3-任务/P/B.md', 'P', { time: OUT }),
		],
		resolvedLinks: {
			'3-任务/P/A.md': { [shared]: 1, [inOnly]: 1, [outOnly]: 1 },
			'3-任务/P/B.md': { [shared]: 2 },
		},
		notes,
		roots: ROOTS,
	});
	const card = buildPeriodTraceProjectCard(snapshot.projects[0]);
	assert.equal(card.categoryCounts.output, 1);
	assert.equal(card.categoryCounts.outcome, 1);
	assert.equal(card.categoryCounts.input, 0);
	assert.equal(card.categoryCounts.other, 0);
	assert.equal(card.taskCount, 2);
	assert.equal(card.totalTaskCount, 2);
	assert.equal(card.inBoundsTaskCount, 1);
	assert.equal(card.lastActivityMs, snapshot.projects[0].lastActivityMs);
	assert.equal('inBoundsLinkCount' in card, false);
	assert.equal('recentLinks' in card, false);
});

test('totalTaskCount 统计项目全部任务文件，含时段外无关联任务', () => {
	const bounds = resolvePeriodTraceBounds(DEFAULT_PERIOD_TRACE_FILTER, NOW);
	const linked = '4-成果/P/时段内.md';
	const snapshot = buildPeriodTraceSnapshot({
		bounds,
		projects: ['P'],
		tasks: [
			task('3-任务/P/A.md', 'P', { time: IN }),
			task('3-任务/P/B.md', 'P', { time: OUT }),
			task('3-任务/P/C.md', 'P', { time: OUT }),
		],
		resolvedLinks: {
			'3-任务/P/C.md': { [linked]: 1 },
		},
		notes: { [linked]: note(linked, { time: IN }) },
		roots: ROOTS,
	});
	const project = snapshot.projects[0];
	const card = buildPeriodTraceProjectCard(project);
	assert.equal(project.tasks.length, 2);
	assert.equal(project.totalTaskCount, 3);
	assert.equal(card.taskCount, 2);
	assert.equal(card.inBoundsTaskCount, 1);
	assert.equal(card.totalTaskCount, 3);
});

test('totalTaskCount 跨时间范围稳定且排除隐藏/不可见项目', () => {
	const wideBounds = resolvePeriodTraceBounds(
		{ kind: 'preset', value: 'updated-two-weeks' },
		NOW,
	);
	const narrowBounds = resolvePeriodTraceBounds(
		{ kind: 'preset', value: 'updated-today' },
		NOW,
	);
	const recent = NOW - 60 * 60 * 1000;
	const old = NOW - 5 * DAY_MS;
	const tasks = [
		task('3-任务/P/A.md', 'P', { time: recent }),
		task('3-任务/P/B.md', 'P', { time: old }),
		task('3-任务/P/C.md', 'P', { time: OUT }),
		task('3-任务/H/T.md', 'H', { time: recent }),
		task('3-任务/G/T.md', 'G', { time: recent }),
	];
	const build = (bounds) =>
		buildPeriodTraceSnapshot({
			bounds,
			projects: ['P', 'H'],
			tasks,
			resolvedLinks: {},
			notes: {},
			roots: ROOTS,
			hiddenProjectNames: ['H'],
		});

	const wide = build(wideBounds);
	const narrow = build(narrowBounds);
	assert.deepEqual(wide.projects.map((p) => p.name), ['P']);
	assert.deepEqual(narrow.projects.map((p) => p.name), ['P']);
	assert.equal(wide.projects[0].tasks.length, 2);
	assert.equal(narrow.projects[0].tasks.length, 1);
	assert.equal(wide.projects[0].totalTaskCount, 3);
	assert.equal(narrow.projects[0].totalTaskCount, 3);
	assert.equal(buildPeriodTraceProjectCard(wide.projects[0]).totalTaskCount, 3);
	assert.equal(buildPeriodTraceProjectCard(narrow.projects[0]).totalTaskCount, 3);
});

test('项目节点 inBoundsLinkCount 按任务累加，与卡片四类去重口径分离', () => {
	const bounds = resolvePeriodTraceBounds(DEFAULT_PERIOD_TRACE_FILTER, NOW);
	const shared = '4-成果/P/共享.md';
	const snapshot = buildPeriodTraceSnapshot({
		bounds,
		projects: ['P'],
		tasks: [
			task('3-任务/P/A.md', 'P', { time: IN }),
			task('3-任务/P/B.md', 'P', { time: IN }),
		],
		resolvedLinks: {
			'3-任务/P/A.md': { [shared]: 1 },
			'3-任务/P/B.md': { [shared]: 1 },
		},
		notes: { [shared]: note(shared, { time: IN }) },
		roots: ROOTS,
	});
	const project = snapshot.projects[0];
	const card = buildPeriodTraceProjectCard(project);
	assert.equal(project.inBoundsLinkCount, 2);
	assert.equal(card.categoryCounts.outcome, 1);
	assert.equal('inBoundsLinkCount' in card, false);
	assert.equal('recentLinks' in card, false);
});

test('prunePeriodTraceDrill 全分支：projects 原样 / 项目失效→L1 / 仅任务失效→L2', () => {
	const bounds = resolvePeriodTraceBounds(DEFAULT_PERIOD_TRACE_FILTER, NOW);
	const snapshot = buildPeriodTraceSnapshot({
		bounds,
		projects: ['P', 'Q'],
		tasks: [
			task('3-任务/P/A.md', 'P', { time: IN }),
			task('3-任务/Q/B.md', 'Q', { time: IN }),
		],
		resolvedLinks: {},
		notes: {},
		roots: ROOTS,
	});
	const l1 = { level: 'projects' };
	const l2 = { level: 'project', project: 'P' };
	const l3 = { level: 'task', project: 'P', task: '3-任务/P/A.md' };
	assert.deepEqual(prunePeriodTraceDrill(l1, snapshot), l1);
	assert.deepEqual(prunePeriodTraceDrill(l2, snapshot), l2);
	assert.deepEqual(prunePeriodTraceDrill(l3, snapshot), l3);
	assert.deepEqual(prunePeriodTraceDrill({ level: 'project', project: 'Z' }, snapshot), l1);
	assert.deepEqual(prunePeriodTraceDrill({ level: 'task', project: 'Z', task: '3-任务/Z/T.md' }, snapshot), l1);
	assert.deepEqual(prunePeriodTraceDrill({ level: 'task', project: 'P', task: '3-任务/P/Missing.md' }, snapshot), l2);
});

test('drill 编解码脏值与旧展开集合忽略：合法值 round-trip 一致，旧字段被静默忽略', () => {
	const drill = { level: 'task', project: 'P', task: '3-任务/P/T.md' };
	const filter = { kind: 'preset', value: 'updated-two-weeks' };
	const encoded = encodePeriodTraceState({ filter, drill });
	assert.deepEqual(encoded, { filter: 'preset:updated-two-weeks', drill });
	const parsed = parsePeriodTraceViewState(encoded);
	assert.deepEqual(parsed, { filter, drill });
	assert.deepEqual(
		parsePeriodTraceViewState({
			...encoded,
			collapsedProjectNames: ['Old'],
			expandedTaskPaths: ['3-任务/Old/T.md'],
		}),
		{ filter, drill },
	);
	for (const bad of [
		null,
		42,
		'projects',
		{},
		{ level: 'nope' },
		{ level: 'project', project: '' },
		{ level: 'project', project: 7 },
		{ level: 'task', project: 'P', task: '' },
		{ level: 'task', project: 'P', task: null },
	]) {
		assert.equal(parsePeriodTraceViewState({ drill: bad }).drill, undefined);
	}
	assert.deepEqual(parsePeriodTraceViewState({ drill: { level: 'projects', project: 123 } }).drill, { level: 'projects' });
	assert.deepEqual(
		mergePeriodTraceViewState(
			{ filter: DEFAULT_PERIOD_TRACE_FILTER, drill: DEFAULT_PERIOD_TRACE_DRILL },
			{ drill },
		).drill,
		drill,
	);
});

function link(path, inBounds) {
	return {
		path,
		title: path.split('/').pop(),
		subPath: path.replace(/\.md$/i, ''),
		mtime: IN,
		ctime: IN,
		kind: 'note',
		inBounds,
	};
}

function byCategory(entries) {
	return {
		input: entries.input ?? [],
		output: entries.output ?? [],
		outcome: entries.outcome ?? [],
		other: entries.other ?? [],
	};
}

test('默认分类：取时段内条目最多的分类', () => {
	const links = byCategory({
		output: [link('2-输出/P/a.md', true)],
		outcome: Array.from({ length: 5 }, (_, i) => link(`4-成果/P/n${i}.md`, true)),
		other: [link('0-辅助/P/x.md', true)],
	});
	assert.equal(pickPeriodTraceDefaultCategory(links), 'outcome');
});

test('默认分类：时段内并列取先者（input→output→outcome→other）', () => {
	const tieInputOutput = byCategory({
		input: [link('1-输入/A/1.md', true), link('1-输入/A/2.md', true)],
		output: [link('2-输出/A/1.md', true), link('2-输出/A/2.md', true)],
	});
	assert.equal(pickPeriodTraceDefaultCategory(tieInputOutput), 'input');

	const tieOutputOutcome = byCategory({
		output: Array.from({ length: 3 }, (_, i) => link(`2-输出/A/o${i}.md`, true)),
		outcome: Array.from({ length: 3 }, (_, i) => link(`4-成果/A/c${i}.md`, true)),
	});
	assert.equal(pickPeriodTraceDefaultCategory(tieOutputOutcome), 'output');
});

test('默认分类：时段内全为 0 时取第一个有总数的分类；全空返回 input', () => {
	const allOut = byCategory({
		output: [
			link('2-输出/A/1.md', false),
			link('2-输出/A/2.md', false),
			link('2-输出/A/3.md', false),
		],
		outcome: [link('4-成果/A/1.md', false)],
	});
	assert.equal(pickPeriodTraceDefaultCategory(allOut), 'output');
	assert.equal(pickPeriodTraceDefaultCategory(byCategory({})), 'input');
});

test('拆分：按 inBounds 分两数组且各自保序', () => {
	const input = [
		link('4-成果/P/1.md', true),
		link('4-成果/P/2.md', false),
		link('4-成果/P/3.md', true),
		link('4-成果/P/4.md', false),
		link('4-成果/P/5.md', true),
	];
	const { inBounds, outOfBounds } = splitPeriodTraceLinks(input);
	assert.deepEqual(
		inBounds.map((l) => l.path),
		['4-成果/P/1.md', '4-成果/P/3.md', '4-成果/P/5.md'],
	);
	assert.deepEqual(
		outOfBounds.map((l) => l.path),
		['4-成果/P/2.md', '4-成果/P/4.md'],
	);
	assert.ok(inBounds.every((l) => l.inBounds));
	assert.ok(outOfBounds.every((l) => !l.inBounds));
	assert.equal(inBounds.length + outOfBounds.length, input.length);
	assert.equal(input.length, 5);
});

test('解析选中分类：仍有条目则沿用，否则回落默认分类', () => {
	const links = byCategory({
		outcome: [link('4-成果/P/1.md', false)],
		output: [link('2-输出/P/1.md', true)],
	});
	assert.equal(resolvePeriodTraceLinkCategory(links, 'outcome'), 'outcome');
	assert.equal(resolvePeriodTraceLinkCategory(links, 'input'), 'output');
	assert.equal(resolvePeriodTraceLinkCategory(links, null), 'output');
});

test('excludeTechnicalOutlinks：剔除指定 source 的技术出链，不改入参且可驱动并集排除', () => {
	const template = '0-辅助/IOTO/My-TP-成果-笔记-默认模板.md';
	const real = '4-成果/P/Report.md';
	const raw = {
		'3-任务/P/旧任务.md': { [template]: 1, [real]: 1 },
		'3-任务/P/新任务.md': { [template]: 1, [real]: 1 },
	};
	const rawCopy = structuredClone(raw);
	const filtered = excludeTechnicalOutlinks(raw, {
		'3-任务/P/旧任务.md': [template],
	});
	assert.deepEqual(raw, rawCopy);
	assert.deepEqual(filtered['3-任务/P/旧任务.md'], { [real]: 1 });
	assert.deepEqual(filtered['3-任务/P/新任务.md'], { [template]: 1, [real]: 1 });

	const bounds = resolvePeriodTraceBounds(
		{ kind: 'preset', value: 'updated-today' },
		NOW,
	);
	const snapshot = buildPeriodTraceSnapshot({
		bounds,
		projects: ['P'],
		tasks: [
			task('3-任务/P/旧任务.md', 'P', { time: OUT }),
			task('3-任务/P/新任务.md', 'P', { time: NOW - 3600_000 }),
		],
		resolvedLinks: filtered,
		notes: {
			[template]: note(template, { time: IN }),
			[real]: note(real, { time: OUT }),
		},
		roots: ROOTS,
	});
	assert.deepEqual(
		snapshot.projects[0].tasks.map((t) => t.path),
		['3-任务/P/新任务.md'],
	);
});

test('lastActivityMs 按 bounds.field 收敛：updated 取 mtime、created 取 ctime、other 不冒充', () => {
	assert.equal(timeByField({ mtime: 11, ctime: 22 }, 'updated'), 11);
	assert.equal(timeByField({ mtime: 11, ctime: 22 }, 'created'), 22);

	const tUpdated = task('3-任务/P/T.md', 'P', { time: IN });
	tUpdated.ctime = IN - 3 * 3600_000;
	const outcomeUpdated = note('4-成果/P/O.md', { time: IN });
	outcomeUpdated.ctime = IN - 2 * 3600_000;
	const otherUpdated = note('0-辅助/P/X.md', { time: NOW });
	const updated = buildPeriodTraceSnapshot({
		bounds: resolvePeriodTraceBounds(
			{ kind: 'preset', value: 'updated-two-weeks' },
			NOW,
		),
		projects: ['P'],
		tasks: [tUpdated],
		resolvedLinks: {
			[tUpdated.path]: {
				[outcomeUpdated.path]: 1,
				[otherUpdated.path]: 1,
			},
		},
		notes: {
			[outcomeUpdated.path]: outcomeUpdated,
			[otherUpdated.path]: otherUpdated,
		},
		roots: ROOTS,
	});
	assert.equal(updated.projects[0].lastActivityMs, tUpdated.mtime);
	assert.equal(updated.projects[0].tasks[0].lastActivityMs, tUpdated.mtime);

	const boundsCreated = resolvePeriodTraceBounds(
		{ kind: 'custom', field: 'created', start: '2026-12-01', end: '2026-12-25' },
		NOW,
	);
	const tCreated = task('3-任务/P/T.md', 'P', { time: IN });
	tCreated.mtime = OUT;
	const outcomeCreated = note('4-成果/P/O.md', { time: IN });
	outcomeCreated.mtime = OUT;
	outcomeCreated.ctime = IN + 3600_000;
	const created = buildPeriodTraceSnapshot({
		bounds: boundsCreated,
		projects: ['P'],
		tasks: [tCreated],
		resolvedLinks: { [tCreated.path]: { [outcomeCreated.path]: 1 } },
		notes: { [outcomeCreated.path]: outcomeCreated },
		roots: ROOTS,
	});
	assert.equal(created.projects[0].lastActivityMs, outcomeCreated.ctime);
	assert.equal(created.projects[0].tasks[0].lastActivityMs, outcomeCreated.ctime);

	const otherOnly = note('0-辅助/P/Only.md', { time: IN });
	const fallback = buildPeriodTraceSnapshot({
		bounds: resolvePeriodTraceBounds(
			{ kind: 'preset', value: 'updated-two-weeks' },
			NOW,
		),
		projects: ['P'],
		tasks: [task('3-任务/P/Old.md', 'P', { time: OUT })],
		resolvedLinks: { '3-任务/P/Old.md': { [otherOnly.path]: 1 } },
		notes: { [otherOnly.path]: otherOnly },
		roots: ROOTS,
	});
	assert.equal(fallback.projects[0].tasks[0].lastActivityMs, otherOnly.mtime);
	assert.equal(fallback.projects[0].lastActivityMs, otherOnly.mtime);
});

test('distinctLinkCount：跨任务去重与卡片四类之和一致，累加 inBoundsLinkCount 不变', () => {
	const bounds = resolvePeriodTraceBounds(DEFAULT_PERIOD_TRACE_FILTER, NOW);
	const shared = '4-成果/P/共享.md';
	const inputPath = '1-输入/P/材料.md';
	const snapshot = buildPeriodTraceSnapshot({
		bounds,
		projects: ['P'],
		tasks: [
			task('3-任务/P/A.md', 'P', { time: IN }),
			task('3-任务/P/B.md', 'P', { time: IN }),
		],
		resolvedLinks: {
			'3-任务/P/A.md': { [shared]: 1, [inputPath]: 1 },
			'3-任务/P/B.md': { [shared]: 1 },
		},
		notes: {
			[shared]: note(shared, { time: IN }),
			[inputPath]: note(inputPath, { time: IN }),
		},
		roots: ROOTS,
	});
	const project = snapshot.projects[0];
	const card = buildPeriodTraceProjectCard(project);
	const sum = Object.values(card.categoryCounts).reduce((a, b) => a + b, 0);
	assert.equal(snapshot.summary.distinctLinkCount, 2);
	assert.equal(sum, 2);
	assert.equal(collectInBoundsLinkPaths(project).size, 2);
	assert.equal(project.inBoundsLinkCount, 3);
	assert.equal(snapshot.summary.linkCount, 3);
});

test('compareByActivityDesc：活动时间降序 → taskInBounds 降序 → 路径升序', () => {
	const rows = [
		{ path: '3-任务/P/B.md', lastActivityMs: IN, taskInBounds: true },
		{ path: '3-任务/P/A.md', lastActivityMs: IN, taskInBounds: true },
		{ path: '3-任务/P/C.md', lastActivityMs: IN, taskInBounds: false },
		{ path: '3-任务/P/D.md', lastActivityMs: IN - DAY_MS, taskInBounds: true },
	];
	assert.deepEqual(
		[...rows].sort(compareByActivityDesc).map((r) => r.path),
		['3-任务/P/A.md', '3-任务/P/B.md', '3-任务/P/C.md', '3-任务/P/D.md'],
	);
});
