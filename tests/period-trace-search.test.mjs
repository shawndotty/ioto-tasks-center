import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createJiti } from 'jiti';

// 项目轨迹 L2 / L3 搜索过滤纯逻辑 + 源码 / CSS 契约（[[Plan-20261226-224801]] §2.8）。
const jiti = createJiti(import.meta.url, { moduleCache: false });
const {
	hasPeriodTraceQuery,
	filterPeriodTraceTasks,
	filterPeriodTraceLinks,
	countPeriodTraceLinkMatches,
	collectPeriodTraceTaskBodyCandidates,
	collectPeriodTraceLinkBodyCandidates,
	matchesPeriodTraceTaskWithoutBody,
	matchesPeriodTraceLinkWithoutBody,
	extractPeriodTraceSnippet,
} = await jiti.import('../src/tasks-center/period-trace-search.ts');
const {
	compileSearchTokens,
	findMatchRanges,
	applySearchHighlight,
} = await jiti.import('../src/tasks-center/search-highlight.ts');

const rendererSource = readFileSync(
	new URL('../src/views/period-trace/card-renderer.ts', import.meta.url),
	'utf8',
);
const viewSource = readFileSync(
	new URL('../src/views/period-trace/periodTraceView.ts', import.meta.url),
	'utf8',
);
const rawCss = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');

function makeTask(path, title, links = {}) {
	return {
		path,
		title,
		projectName: 'P',
		ctime: 0,
		mtime: 0,
		taskInBounds: true,
		links: {
			input: links.input ?? [],
			output: links.output ?? [],
			outcome: links.outcome ?? [],
			other: links.other ?? [],
		},
		inBoundsCount: 0,
		outOfBoundsCount: 0,
	};
}

function makeLink(path, title, extra = {}) {
	return {
		path,
		title,
		subPath: path.replace(/\.md$/i, ''),
		mtime: 0,
		ctime: 0,
		kind: 'note',
		inBounds: true,
		...extra,
	};
}

function findRule(source, selectorPattern) {
	const re = new RegExp(`${selectorPattern}\\s*\\{([^{}]*)\\}`, 'm');
	const match = source.match(re);
	return match ? match[1] : null;
}

// --- 词法 ---

test('词法：纯空白不算查询，全角空格 / 重复词归一', () => {
	assert.equal(hasPeriodTraceQuery(''), false);
	assert.equal(hasPeriodTraceQuery('   \t '), false);
	assert.equal(hasPeriodTraceQuery('　　'), false);
	assert.equal(hasPeriodTraceQuery('alpha'), true);
});

test('过滤：空查询原样返回输入且 matched === total', () => {
	const tasks = [makeTask('a.md', 'A'), makeTask('b.md', 'B')];
	const result = filterPeriodTraceTasks(tasks, () => undefined, '   ');
	assert.equal(result.total, 2);
	assert.equal(result.matched, 2);
	assert.equal(result.items.length, 2);
	assert.equal(result.items[0], tasks[0]);
	assert.equal(result.items[1], tasks[1]);
});

// --- L2 任务 ---

test('L2：标题命中、正文命中、标题 + 正文组合命中（词间 AND）', () => {
	const tasks = [
		makeTask('a.md', 'Alpha plan'),
		makeTask('b.md', 'Beta plan'),
		makeTask('c.md', 'Gamma plan'),
		makeTask('d.md', 'Delta plan'),
	];
	const bodies = new Map([
		['b.md', '这里包含 alpha 的正文'],
		['c.md', 'alpha 和 beta 都出现在正文'],
		['d.md', '无关内容'],
	]);
	const getBody = (path) => bodies.get(path);

	assert.deepEqual(
		filterPeriodTraceTasks(tasks, getBody, 'ALPHA').items.map((t) => t.path),
		['a.md', 'b.md', 'c.md'],
	);
	assert.deepEqual(
		filterPeriodTraceTasks(tasks, getBody, 'beta').items.map((t) => t.path),
		['b.md', 'c.md'],
	);
	assert.deepEqual(
		filterPeriodTraceTasks(tasks, getBody, 'alpha beta').items.map((t) => t.path),
		['b.md', 'c.md'],
	);
});

test('L2：保持原顺序、matched/total 正确、getBody undefined 时只判标题', () => {
	const tasks = [
		makeTask('1.md', 'alpha one'),
		makeTask('2.md', 'alpha two'),
		makeTask('3.md', 'three'),
	];
	const result = filterPeriodTraceTasks(tasks, () => undefined, 'alpha');
	assert.deepEqual(result.items.map((t) => t.path), ['1.md', '2.md']);
	assert.equal(result.matched, 2);
	assert.equal(result.total, 3);

	const bodyHit = filterPeriodTraceTasks(tasks, (p) =>
		p === '3.md' ? 'hidden alpha' : undefined, 'alpha');
	assert.deepEqual(bodyHit.items.map((t) => t.path), ['1.md', '2.md', '3.md']);
});

test('L2：多词 AND 与大小写 / 全词选项透传', () => {
	const tasks = [
		makeTask('a.md', 'Alpha Beta'),
		makeTask('b.md', 'Alphabet'),
	];
	const whole = filterPeriodTraceTasks(tasks, () => undefined, 'alpha', {
		wholeWord: true,
	});
	assert.deepEqual(whole.items.map((t) => t.path), ['a.md']);

	const sensitive = filterPeriodTraceTasks(tasks, () => undefined, 'alpha', {
		caseSensitive: true,
	});
	assert.equal(sensitive.matched, 0);

	assert.deepEqual(
		filterPeriodTraceTasks(tasks, () => undefined, 'alpha beta').items.map(
			(t) => t.path,
		),
		['a.md'],
	);
});

test('matchesPeriodTraceTaskWithoutBody 与 compileSearchTokens 同源', () => {
	const compiled = compileSearchTokens(['alpha', 'beta']);
	assert.equal(
		matchesPeriodTraceTaskWithoutBody(makeTask('a.md', 'alpha beta'), compiled),
		true,
	);
	assert.equal(
		matchesPeriodTraceTaskWithoutBody(makeTask('a.md', 'alpha only'), compiled),
		false,
	);
});

// --- L3 关联 ---

test('L3：标题 / 别名 / 正文命中与组合 AND', () => {
	const links = [
		makeLink('a.md', 'Alpha note'),
		makeLink('b.md', 'Beta note', { alias: 'Gamma alias' }),
		makeLink('c.md', 'Gamma note'),
	];
	const bodies = new Map([
		['b.md', 'alpha 在正文'],
		['c.md', 'gamma body'],
	]);
	const getBody = (p) => bodies.get(p);

	assert.deepEqual(
		filterPeriodTraceLinks(links, getBody, 'alpha').items.map((l) => l.path),
		['a.md', 'b.md'],
	);
	assert.deepEqual(
		filterPeriodTraceLinks(links, getBody, 'alias').items.map((l) => l.path),
		['b.md'],
	);
	assert.deepEqual(
		filterPeriodTraceLinks(links, getBody, 'gamma').items.map((l) => l.path),
		['b.md', 'c.md'],
	);
	assert.deepEqual(
		filterPeriodTraceLinks(links, getBody, 'alpha gamma').items.map((l) => l.path),
		['b.md'],
	);
	assert.equal(filterPeriodTraceLinks(links, getBody, 'nope').matched, 0);
});

test('L3：四类 Tab 计数与 pendingBody 判定', () => {
	const task = makeTask('t.md', 'Task', {
		input: [makeLink('in1.md', 'Alpha input')],
		output: [makeLink('out1.md', 'Other output')],
		outcome: [makeLink('out2.png', 'Alpha image')],
		other: [makeLink('o1.md', 'Other note')],
	});
	const getBody = (p) => (p === 'out1.md' ? 'contains alpha' : undefined);

	const result = countPeriodTraceLinkMatches(task, getBody, 'alpha');
	assert.equal(result.counts.input, 1);
	assert.equal(result.counts.output, 1);
	assert.equal(result.counts.outcome, 1);
	assert.equal(result.counts.other, 0);
	assert.equal(result.pendingBody.input, false);
	assert.equal(result.pendingBody.output, false);
	assert.equal(result.pendingBody.outcome, false);
	// o1.md 是 Markdown、标题未满足全部词、正文未缓存 → 待索引
	assert.equal(result.pendingBody.other, true);
});

test('L3：无查询时 Tab 计数为原始长度且 pendingBody 全 false', () => {
	const task = makeTask('t.md', 'Task', {
		input: [makeLink('in1.md', 'A')],
		output: [],
		outcome: [makeLink('out2.md', 'B')],
		other: [makeLink('o1.md', 'C')],
	});
	const result = countPeriodTraceLinkMatches(task, () => undefined, '');
	assert.equal(result.counts.input, 1);
	assert.equal(result.counts.output, 0);
	assert.equal(result.counts.outcome, 1);
	assert.equal(result.counts.other, 1);
	assert.deepEqual(result.pendingBody, {
		input: false,
		output: false,
		outcome: false,
		other: false,
	});
});

test('L3：非 Markdown 未缓存不会标记 pendingBody', () => {
	const task = makeTask('t.md', 'Task', {
		input: [makeLink('a.png', 'Image', { kind: 'note' })],
	});
	const result = countPeriodTraceLinkMatches(task, () => undefined, 'zzz');
	assert.equal(result.pendingBody.input, false);
	assert.equal(result.counts.input, 0);
});

test('L3：filterPeriodTraceLinks 后 split 时段内 / 外口径一致', () => {
	const links = [
		makeLink('in.md', 'Alpha in', { inBounds: true }),
		makeLink('out.md', 'Alpha out', { inBounds: false }),
		makeLink('no.md', 'Other', { inBounds: true }),
	];
	const filtered = filterPeriodTraceLinks(links, () => undefined, 'alpha');
	const inBounds = filtered.items.filter((l) => l.inBounds);
	const outOfBounds = filtered.items.filter((l) => !l.inBounds);
	assert.deepEqual(inBounds.map((l) => l.path), ['in.md']);
	assert.deepEqual(outOfBounds.map((l) => l.path), ['out.md']);
	assert.equal(filtered.matched, 2);
	assert.equal(filtered.total, 3);
});

test('matchesPeriodTraceLinkWithoutBody 检查标题与别名', () => {
	const compiled = compileSearchTokens(['gamma']);
	assert.equal(
		matchesPeriodTraceLinkWithoutBody(
			makeLink('a.md', 'Beta', { alias: 'Gamma alias' }),
			compiled,
		),
		true,
	);
	assert.equal(
		matchesPeriodTraceLinkWithoutBody(makeLink('a.md', 'Beta'), compiled),
		false,
	);
});

// --- 候选收集 ---

test('候选收集：任务跳过标题已满足 / 非 md / 已缓存 / 去重；空查询返回空', () => {
	const tasks = [
		makeTask('hit.md', 'alpha task'),
		makeTask('need.md', 'other task'),
		makeTask('need.md', 'other task'),
		makeTask('image.png', 'other image'),
		makeTask('cached.md', 'other cached'),
	];
	const cached = new Set(['cached.md']);
	const getBody = (p) => (cached.has(p) ? 'alpha body' : undefined);

	assert.deepEqual(
		collectPeriodTraceTaskBodyCandidates(tasks, getBody, 'alpha'),
		['need.md'],
	);
	assert.deepEqual(collectPeriodTraceTaskBodyCandidates(tasks, getBody, '  '), []);
});

test('候选收集：关联跳过标题 / 别名已满足、非 md、已缓存、去重', () => {
	const links = [
		makeLink('hit.md', 'alpha link'),
		makeLink('alias.md', 'other', { alias: 'alpha alias' }),
		makeLink('need.md', 'other'),
		makeLink('need.md', 'other'),
		makeLink('pic.png', 'other'),
		makeLink('cached.md', 'other'),
	];
	const cached = new Set(['cached.md']);
	const getBody = (p) => (cached.has(p) ? 'alpha body' : undefined);

	assert.deepEqual(
		collectPeriodTraceLinkBodyCandidates(links, getBody, 'alpha'),
		['need.md'],
	);
	assert.deepEqual(collectPeriodTraceLinkBodyCandidates(links, getBody, ''), []);
});

// --- 片段 ---

test('片段：首个命中行截取、radius 裁剪加省略号、折叠空白', () => {
	const body = '第一行无命中\n\n这里有  很多   空白  target  内容  在这里  ' + 'x'.repeat(100) + '\n最后一行 target';
	const snippet = extractPeriodTraceSnippet(body, ['target'], 10);
	assert.ok(snippet);
	assert.equal(snippet.includes('\n'), false);
	assert.equal(snippet.includes('  '), false);
	assert.match(snippet, /target/);
	assert.match(snippet, /…$/);
	assert.match(snippet, /^…/);
});

test('片段：多词取最早命中、无命中返回 null', () => {
	const body = 'aaa second 第一处 beta 之后 alpha';
	const snippet = extractPeriodTraceSnippet(body, ['beta', 'alpha'], 40);
	assert.ok(snippet);
	assert.match(snippet, /beta/);
	assert.equal(extractPeriodTraceSnippet(body, ['missing'], 40), null);
	assert.equal(extractPeriodTraceSnippet('', ['x'], 40), null);
	assert.equal(extractPeriodTraceSnippet(body, [], 40), null);
});

test('片段：短行不裁剪，命中区间可被再次定位（多词区间合并）', () => {
	const line = 'short alpha beta line';
	const snippet = extractPeriodTraceSnippet(line, ['alpha', 'beta'], 40);
	assert.equal(snippet, line);
	const ranges = findMatchRanges(snippet, ['alpha', 'beta']);
	assert.equal(ranges.length, 2);
	assert.ok(ranges[0].start < ranges[0].end);
	assert.equal(ranges[0].end <= ranges[1].start, true);

	const overlap = findMatchRanges('alpha beta', ['alpha', 'alph']);
	assert.equal(overlap.length, 1, '重叠命中区间应合并');
	assert.equal(typeof applySearchHighlight, 'function');
});

// --- 源码 / CSS 契约 ---

test('视图：搜索栏在 buildShell 中建在 listEl 之前，render 不重建搜索栏', () => {
	const shellStart = viewSource.indexOf('private buildShell()');
	assert.ok(shellStart > -1);
	const shell = viewSource.slice(shellStart, shellStart + 900);
	const searchIdx = shell.indexOf('new PeriodTraceSearchBar');
	const listIdx = shell.indexOf("'ioto-pt-list'");
	assert.ok(searchIdx > -1, 'buildShell 缺少搜索栏创建');
	assert.ok(listIdx > -1, 'buildShell 缺少 listEl 创建');
	assert.ok(searchIdx < listIdx, '搜索栏必须在 listEl 之前创建');
	assert.equal(viewSource.includes('bodyEl.empty()'), false);
});

test('渲染层：面包屑 / 列表分区、高亮、片段、Tab 计数与 clear-search', () => {
	assert.match(rendererSource, /export function renderPeriodTraceBreadcrumb/);
	assert.match(rendererSource, /applySearchHighlight/);
	assert.match(rendererSource, /extractPeriodTraceSnippet/);
	assert.match(rendererSource, /countPeriodTraceLinkMatches/);
	assert.match(rendererSource, /data-pt-action': 'clear-search'/);
	assert.equal(rendererSource.includes('bodyEl.empty()'), false);
	assert.match(viewSource, /action === 'clear-search'/);
});

test('CSS：搜索栏 / 片段 / 列表布局选择器迁移到位', () => {
	assert.ok(findRule(css, '\\.ioto-pt-search'));
	assert.ok(findRule(css, '\\.ioto-pt-search__input'));
	assert.ok(findRule(css, '\\.ioto-pt-snippet'));
	assert.ok(findRule(css, '\\.ioto-pt-link-row__snippet'));
	assert.ok(
		findRule(
			css,
			'\\.ioto-pt-list\\[data-drill-level="projects"\\],\\s*\\.ioto-pt-list\\[data-drill-level="project"\\]',
		),
	);
	assert.ok(findRule(css, '\\.ioto-pt-list\\[data-drill-level="task"\\]'));
	assert.equal(
		/\.ioto-pt-body\[data-drill-level=/.test(css),
		false,
		'旧 body 布局选择器应已迁移到 .ioto-pt-list',
	);
});

test('CSS：空态跨列居中（L1 / L2 网格布局）', () => {
	const empty = findRule(css, '\\.ioto-pt-empty');
	assert.ok(empty, '缺少 .ioto-pt-empty 规则');
	assert.match(empty, /grid-column\s*:\s*1\s*\/\s*-1\s*;/);
	assert.match(empty, /text-align\s*:\s*center\s*;/);
});

test('CSS：空态清除搜索按钮具备内边距与悬停 / 焦点态', () => {
	const clear = findRule(css, '\\.ioto-pt-search-clear');
	assert.ok(clear, '缺少 .ioto-pt-search-clear 规则');
	assert.match(
		css,
		/button:not\(\.clickable-icon\)\.ioto-pt-search-clear\s*\{/,
		'清除按钮需提权到 button:not(.clickable-icon) 之上，避免核心按钮底色/文字色覆盖',
	);
	assert.match(clear, /display\s*:\s*inline-flex\s*;/);
	assert.match(clear, /padding\s*:\s*2px\s+8px\s*;/);
	assert.doesNotMatch(clear, /padding\s*:\s*0\s*;/);
	assert.match(clear, /border-radius\s*:\s*var\(--ioto-pt-chip-radius\)\s*;/);
	assert.ok(findRule(css, '\\.ioto-pt-search-clear:hover'), '缺少 :hover 规则');
	assert.match(
		findRule(css, '\\.ioto-pt-search-clear:hover'),
		/background\s*:\s*var\(--background-modifier-hover\)\s*;/,
	);
	const focus = findRule(css, '\\.ioto-pt-search-clear:focus-visible');
	assert.ok(focus, '缺少 :focus-visible 规则');
	assert.match(focus, /outline\s*:\s*2px\s+solid\s+var\(--interactive-accent\)\s*;/);
});
