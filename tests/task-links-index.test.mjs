import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });
const {
	buildTaskLinkFolderView,
	buildTaskLinksIndex,
	collectOtherOutlinkPaths,
	filterLinkSections,
	filterTaskLinks,
	findRelaxHints,
	findRelaxHintsForCategories,
	getLeafFolderName,
	matchesEntryWithoutBody,
	resolveTaskParentPaths,
	toTaskLinkEntry,
} = await jiti.import('../src/tasks-center/task-links-index.ts');
const { compileSearchTokens } = await jiti.import(
	'../src/tasks-center/search-highlight.ts',
);

const ROOTS = {
	tasksRootPath: '3-任务',
	inputRootPath: '1-输入',
	outputRootPath: '2-输出',
	outcomeRootPath: '4-成果',
};

function createTask(title, options = {}) {
	return {
		name: `${title}.md`,
		basename: title,
		title,
		path: options.path ?? `3-任务/项目A/${title}.md`,
		mtime: 0,
		ctime: 0,
		size: 0,
		starred: false,
		status: {
			key: 'todo',
			label: '待开始',
			totalTaskCount: 0,
			completedTaskCount: 0,
			summary: '',
		},
		upTaskTitles: options.upTaskTitles ?? [],
		content: '',
	};
}

test('其他链接：三个根下的路径全部排除', () => {
	assert.deepEqual(
		collectOtherOutlinkPaths(
			[
				'1-输入/2026-01-01 素材.md',
				'2-输出/如何做.md',
				'4-成果/Report-1.md',
				'1-输入/子目录/图.png',
			],
			ROOTS,
			[],
		),
		[],
	);
});

test('其他链接：同名前缀根目录不算命中', () => {
	assert.deepEqual(
		collectOtherOutlinkPaths(['1-输入法/z.md'], ROOTS, []),
		['1-输入法/z.md'],
	);
});

test('其他链接：排除集（自身 + 子任务）不进结果', () => {
	assert.deepEqual(
		collectOtherOutlinkPaths(
			[
				'3-任务/项目/子任务.md',
				'3-任务/项目/本任务.md',
				'0-辅助/附件/a.pdf',
			],
			ROOTS,
			['3-任务/项目/子任务.md', '3-任务/项目/本任务.md'],
		),
		['0-辅助/附件/a.pdf'],
	);
});

test('其他链接：父任务不排除（frontmatter 出链是真实链接）', () => {
	assert.deepEqual(
		collectOtherOutlinkPaths(
			['3-任务/IOTO Task Center/IOTO Task Center-计划-V277.md'],
			ROOTS,
			['3-任务/IOTO Task Center/任务链接浏览窗口.md'],
		),
		['3-任务/IOTO Task Center/IOTO Task Center-计划-V277.md'],
	);
});

test('其他链接：重复输入去重且按数字序排序', () => {
	assert.deepEqual(
		collectOtherOutlinkPaths(
			['0-辅助/10.md', '0-辅助/2.md', '0-辅助/10.md', '0-辅助/1.md'],
			ROOTS,
			[],
		),
		['0-辅助/1.md', '0-辅助/2.md', '0-辅助/10.md'],
	);
});

test('子任务按传入顺序进入 childrenByParentPath，父任务不在自己的子列表里', () => {
	const parent = createTask('父任务');
	const first = createTask('子任务一', { upTaskTitles: ['父任务'] });
	const second = createTask('子任务二', { upTaskTitles: ['父任务'] });
	const third = createTask('子任务三', { upTaskTitles: ['父任务'] });

	const index = buildTaskLinksIndex([third, parent, first, second]);
	const children = index.childrenByParentPath.get(parent.path) ?? [];

	assert.deepEqual(
		children.map((task) => task.title),
		['子任务三', '子任务一', '子任务二'],
	);
	assert.equal(index.childrenByParentPath.has(first.path), false);
	assert.equal(index.parentPathByTaskPath.get(first.path), parent.path);
});

test('父级解析：注入解析器命中时优先用它', () => {
	const parentA = createTask('父任务', { path: '3-任务/项目A/父任务.md' });
	const parentB = createTask('父任务', { path: '3-任务/项目B/父任务.md' });
	const child = createTask('子任务', {
		path: '3-任务/项目B/子任务.md',
		upTaskTitles: ['父任务'],
	});

	const index = buildTaskLinksIndex([parentA, parentB, child], () => parentA.path);

	assert.equal(index.parentPathByTaskPath.get(child.path), parentA.path);
});

test('父级解析：解析器返回集合外的路径时退回同目录候选', () => {
	const parentA = createTask('父任务', { path: '3-任务/项目A/父任务.md' });
	const parentB = createTask('父任务', { path: '3-任务/项目B/父任务.md' });
	const child = createTask('子任务', {
		path: '3-任务/项目B/子任务.md',
		upTaskTitles: ['父任务'],
	});

	const index = buildTaskLinksIndex(
		[parentA, parentB, child],
		() => '4-成果/不存在.md',
	);

	assert.equal(index.parentPathByTaskPath.get(child.path), parentB.path);
});

test('父级解析：跨项目同名时取路径字典序第一', () => {
	const parentA = createTask('父任务', { path: '3-任务/项目A/父任务.md' });
	const parentB = createTask('父任务', { path: '3-任务/项目B/父任务.md' });
	const child = createTask('子任务', {
		path: '3-任务/项目C/子任务.md',
		upTaskTitles: ['父任务'],
	});

	const index = buildTaskLinksIndex([parentB, parentA, child]);

	assert.equal(index.parentPathByTaskPath.get(child.path), parentA.path);
});

test('自反 UpTask 不产生父级，A↔B 互指不会死循环', () => {
	const selfRef = createTask('自指任务', { upTaskTitles: ['自指任务'] });
	const taskA = createTask('任务A', { upTaskTitles: ['任务B'] });
	const taskB = createTask('任务B', { upTaskTitles: ['任务A'] });

	const index = buildTaskLinksIndex([selfRef, taskA, taskB]);

	assert.equal(index.parentPathByTaskPath.has(selfRef.path), false);
	assert.equal(index.parentPathByTaskPath.get(taskA.path), taskB.path);
	assert.equal(index.parentPathByTaskPath.get(taskB.path), taskA.path);
});

test('父级行可列出全部可解析的 UpTask', () => {
	const parentA = createTask('父任务甲');
	const parentB = createTask('父任务乙');
	const child = createTask('子任务', {
		upTaskTitles: ['父任务甲', '父任务乙', '父任务甲'],
	});

	const index = buildTaskLinksIndex([parentA, parentB, child]);

	assert.deepEqual(resolveTaskParentPaths(index, child), [
		parentA.path,
		parentB.path,
	]);
});

test('展示标题：关闭项目名前缀时剥离，开启时保留', () => {
	const task = createTask('项目A-子任务');

	assert.equal(toTaskLinkEntry(task, false).title, '子任务');
	assert.equal(toTaskLinkEntry(task, true).title, '项目A-子任务');
	assert.equal(toTaskLinkEntry(task, false).subPath, '3-任务/项目A/项目A-子任务');
});

test('展示标题：传入别名时附加 alias，不传时无 alias 键', () => {
	const task = createTask('项目A-子任务');

	const withAlias = toTaskLinkEntry(task, false, '子任务别名');
	assert.equal(withAlias.alias, '子任务别名');
	assert.equal(withAlias.title, '子任务');

	const legacy = toTaskLinkEntry(task, false);
	assert.equal(Object.hasOwn(legacy, 'alias'), false);
	assert.equal(Object.hasOwn(toTaskLinkEntry(task, false, ''), 'alias'), false);
});

test('搜索过滤：标题范围同时匹配原名与首别名', () => {
	const aliased = {
		path: '1-输入/2026-01-01 原始资料.md',
		title: '2026-01-01 原始资料',
		subPath: '1-输入/2026-01-01 原始资料',
		kind: 'note',
		alias: '别名关键词',
	};
	const plain = {
		path: '1-输入/普通.md',
		title: '普通',
		subPath: '1-输入/普通',
		kind: 'note',
	};
	const external = {
		path: 'https://example.com/别名关键词',
		title: '示例',
		subPath: 'https://example.com/别名关键词',
		kind: 'external',
		subtitle: 'example.com',
	};
	const snapshot = {
		sections: {
			subtask: [],
			input: [aliased, plain],
			output: [],
			outcome: [],
			other: [],
			external: [external],
		},
	};

	for (const options of [{ scope: 'title' }, { scope: 'both' }, {}]) {
		const byAlias = filterTaskLinks(snapshot, '别名关键词', new Map(), options);
		assert.deepEqual(
			byAlias.sections.input.map((entry) => entry.path),
			[aliased.path],
		);
		assert.equal(byAlias.counts.input, 1);
	}

	const byOriginal = filterTaskLinks(snapshot, '2026-01-01', new Map(), {
		scope: 'title',
	});
	assert.deepEqual(
		byOriginal.sections.input.map((entry) => entry.path),
		[aliased.path],
	);

	const noMatch = filterTaskLinks(snapshot, '普通', new Map(), {
		scope: 'title',
	});
	assert.deepEqual(
		noMatch.sections.input.map((entry) => entry.path),
		[plain.path],
	);

	const externalHit = filterTaskLinks(snapshot, '示例', new Map(), {
		scope: 'title',
	});
	assert.equal(externalHit.counts.external, 1);
});

test('搜索过滤：标题命中 / 正文命中 / 大小写不敏感 / 中文子串', () => {
	const alpha = createTask('Alpha 任务');
	const beta = createTask('贝塔任务');
	const gamma = createTask('Gamma 任务');
	const snapshot = {
		sections: {
			subtask: [alpha],
			input: [beta],
			output: [gamma],
			outcome: [],
		},
	};
	const bodies = new Map([[beta.path, '正文里提到了 ALPHA 这个关键词']]);

	const byTitle = filterTaskLinks(snapshot, 'alpha', bodies);
	assert.deepEqual(
		byTitle.sections.subtask.map((entry) => entry.path),
		[alpha.path],
	);
	assert.deepEqual(
		byTitle.sections.input.map((entry) => entry.path),
		[beta.path],
		'正文命中也要计入',
	);
	assert.deepEqual(byTitle.counts, {
		subtask: 1,
		input: 1,
		output: 0,
		outcome: 0,
		other: 0,
		external: 0,
	});

	const byChinese = filterTaskLinks(snapshot, '贝塔', bodies);
	assert.deepEqual(
		byChinese.sections.input.map((entry) => entry.path),
		[beta.path],
	);
});

// 搜索范围 / 大小写 / 全词（[[Plan-20261029-083909]] §三 S2 / §四 S6）。
// 三个维度全是可选参数，默认值必须与旧语义逐条相同。
function createSearchFixture() {
	// 标题命中：Alpha 任务 / 正文命中：贝塔任务 / 都不命中：Gamma 任务
	const alpha = createTask('Alpha 任务');
	const beta = createTask('贝塔任务');
	const gamma = createTask('Gamma 任务');
	const foobar = createTask('Foobar 说明');
	return {
		alpha,
		beta,
		gamma,
		foobar,
		snapshot: {
			sections: {
				subtask: [alpha, foobar],
				input: [beta],
				output: [gamma],
				outcome: [],
			},
		},
		bodies: new Map([[beta.path, '正文里提到了 ALPHA 这个关键词']]),
	};
}

test('搜索范围：scope=title 只看标题，正文命中被排除', () => {
	const { alpha, beta, snapshot, bodies } = createSearchFixture();
	const result = filterTaskLinks(snapshot, 'alpha', bodies, {
		scope: 'title',
	});
	assert.deepEqual(
		result.sections.subtask.map((entry) => entry.path),
		[alpha.path],
	);
	assert.deepEqual(result.sections.input, []);
	assert.equal(result.counts.input, 0);
});

test('搜索范围：scope=body 只看正文，标题命中被排除', () => {
	const { alpha, beta, snapshot, bodies } = createSearchFixture();
	const result = filterTaskLinks(snapshot, 'alpha', bodies, {
		scope: 'body',
	});
	assert.deepEqual(result.sections.subtask, []);
	assert.deepEqual(
		result.sections.input.map((entry) => entry.path),
		[beta.path],
	);
});

test('搜索范围：不传 options 与 scope=both 结果逐条相同（默认等价）', () => {
	const { snapshot, bodies } = createSearchFixture();
	const fallback = filterTaskLinks(snapshot, 'alpha', bodies);
	const explicit = filterTaskLinks(snapshot, 'alpha', bodies, {
		scope: 'both',
		// 另外两项显式写默认值，确认「默认 = 旧语义」不是靠参数缺省碰巧成立
		caseSensitive: false,
		wholeWord: false,
	});
	assert.deepEqual(explicit.counts, fallback.counts);
	for (const category of ['subtask', 'input', 'output', 'outcome', 'other']) {
		assert.deepEqual(
			explicit.sections[category].map((entry) => entry.path),
			fallback.sections[category].map((entry) => entry.path),
			category,
		);
	}
});

test('大小写：caseSensitive=true 时 Alpha 与 alpha 区分', () => {
	const { snapshot, bodies } = createSearchFixture();
	assert.equal(filterTaskLinks(snapshot, 'alpha', bodies).counts.subtask, 1);
	assert.equal(
		filterTaskLinks(snapshot, 'alpha', bodies, { caseSensitive: true }).counts
			.subtask,
		0,
	);
	assert.equal(
		filterTaskLinks(snapshot, 'Alpha', bodies, { caseSensitive: true }).counts
			.subtask,
		1,
	);
});

test('全词：标题 Foobar 对 foo 不再命中', () => {
	const { snapshot, bodies } = createSearchFixture();
	assert.equal(filterTaskLinks(snapshot, 'foo', bodies).counts.subtask, 1);
	assert.equal(
		filterTaskLinks(snapshot, 'foo', bodies, { wholeWord: true }).counts.subtask,
		0,
	);
	// 中文在全词下仍按子串处理（不是 \b 语义）
	const chinese = createTask('卡片笔记-2026');
	assert.equal(
		filterTaskLinks(
			{ sections: { subtask: [chinese], input: [], output: [], outcome: [] } },
			'笔记',
			new Map(),
			{ wholeWord: true },
		).counts.subtask,
		1,
	);
});

test('空态归因：单开关生效 → 恰好 1 条 hint 且 count 正确', () => {
	const { snapshot, bodies } = createSearchFixture();
	const hints = findRelaxHints(
		snapshot,
		'alpha',
		bodies,
		{ scope: 'body' },
		'subtask',
	);
	assert.deepEqual(hints, [{ relax: 'scope', count: 1 }]);
});

test('空态归因：全默认 → []', () => {
	const { snapshot, bodies } = createSearchFixture();
	assert.deepEqual(
		findRelaxHints(snapshot, 'alpha', bodies, {}, 'subtask'),
		[],
	);
});

test('空态归因：两个开关同时生效 → 各自能归因', () => {
	// 标题 `Alpha` 大写、正文 `alpha` 小写；区分大小写 + 仅标题 → 0 条，
	// 放宽「范围」（正文小写命中）或「大小写」（标题大写命中）都能回到 1 条。
	const titled = createTask('Alpha 笔记');
	const bodyOnly = createTask('无关任务');
	const snapshot = {
		sections: {
			subtask: [titled, bodyOnly],
			input: [],
			output: [],
			outcome: [],
		},
	};
	const bodies = new Map([[bodyOnly.path, '这里是 alpha 的正文']]);

	assert.equal(
		filterTaskLinks(snapshot, 'alpha', bodies, {
			scope: 'title',
			caseSensitive: true,
		}).counts.subtask,
		0,
	);

	assert.deepEqual(
		findRelaxHints(
			snapshot,
			'alpha',
			bodies,
			{ scope: 'title', caseSensitive: true },
			'subtask',
		),
		[
			{ relax: 'scope', count: 1 },
			{ relax: 'caseSensitive', count: 1 },
		],
	);
});

test('空态归因：放宽后仍 0 条的维度不进 hint', () => {
	const { snapshot, bodies } = createSearchFixture();
	// `Gamma 任务` 只在 output；subtask 里搜一个不存在的词 → 三个维度都放宽也 0 条
	assert.deepEqual(
		findRelaxHints(
			snapshot,
			'Gamma',
			bodies,
			{ scope: 'title', caseSensitive: true, wholeWord: true },
			'subtask',
		),
		[],
	);
});

test('搜索过滤：空词返回全量且计数等于长度，无命中返回空数组', () => {
	const alpha = createTask('Alpha');
	const beta = createTask('Beta');
	const snapshot = {
		sections: {
			subtask: [alpha, beta],
			input: [],
			output: [beta],
			outcome: [],
		},
	};

	const empty = filterTaskLinks(snapshot, '   ', new Map());
	assert.equal(empty.sections.subtask.length, 2);
	assert.deepEqual(empty.counts, {
		subtask: 2,
		input: 0,
		output: 1,
		outcome: 0,
		other: 0,
		external: 0,
	});

	const noHit = filterTaskLinks(snapshot, 'zzz', new Map());
	assert.deepEqual(noHit.sections.subtask, []);
	assert.deepEqual(noHit.counts, {
		subtask: 0,
		input: 0,
		output: 0,
		outcome: 0,
		other: 0,
		external: 0,
	});
});

// 多词 = 文档级 AND（[[Plan-20261029-230738]] §二 / §四 S7）。
// 反例是重点：只要有一条「单词命中就留下」，这里会立刻变绿 → 说明退化成 OR 了。
function createAndFixture() {
	// 跨字段：标题只有 alpha，正文只有 贝塔
	const cross = createTask('Alpha 任务', { path: '3-任务/项目A/Alpha 任务.md' });
	// 单词各占一边：只含 alpha / 只含 贝塔
	const onlyTitle = createTask('Alpha 独占', {
		path: '3-任务/项目A/Alpha 独占.md',
	});
	const onlyBody = createTask('Gamma 说明', {
		path: '3-任务/项目A/Gamma 说明.md',
	});
	const bodies = new Map([
		[cross.path, '正文提到了贝塔'],
		[onlyTitle.path, '这段正文什么都没有'],
		[onlyBody.path, '这段正文有 贝塔'],
	]);
	return {
		cross,
		onlyTitle,
		onlyBody,
		bodies,
		snapshot: {
			sections: {
				subtask: [cross, onlyTitle, onlyBody],
				input: [],
				output: [],
				outcome: [],
			},
		},
	};
}

test('AND：标题含一词 + 正文含另一词 → 命中（跨字段合计）', () => {
	const { cross, bodies, snapshot } = createAndFixture();
	const result = filterTaskLinks(snapshot, 'alpha 贝塔', bodies);
	assert.deepEqual(
		result.sections.subtask.map((entry) => entry.path),
		[cross.path],
	);
	assert.equal(result.counts.subtask, 1);
});

test('AND：只命中一个词的条目全部消失（防退化成 OR）', () => {
	// 两条各占一个词，谁都不满足 AND
	const alphaOnly = createTask('Alpha 独占', {
		path: '3-任务/项目A/Alpha 独占.md',
	});
	const betaOnly = createTask('贝塔 说明', {
		path: '3-任务/项目A/贝塔 说明.md',
	});
	const bodies = new Map([
		[alphaOnly.path, '正文没有任何关键词'],
		[betaOnly.path, '正文只有 贝塔'],
	]);
	const snapshot = {
		sections: { subtask: [alphaOnly, betaOnly], input: [], output: [], outcome: [] },
	};

	assert.deepEqual(filterTaskLinks(snapshot, 'alpha 贝塔', bodies).sections.subtask, []);
	// 单词各自仍能命中 → 不是把词弄丢了，而是真的要求「都命中」
	assert.equal(filterTaskLinks(snapshot, 'alpha', bodies).counts.subtask, 1);
	assert.equal(filterTaskLinks(snapshot, '贝塔', bodies).counts.subtask, 1);
});

test('AND：scope 先收窄再逐词判（标题 / 正文各自算数）', () => {
	const { bodies, snapshot } = createAndFixture();
	assert.deepEqual(
		filterTaskLinks(snapshot, 'alpha 贝塔', bodies, { scope: 'title' })
			.sections.subtask,
		[],
		'仅标题时正文里的 贝塔 不算数',
	);
	assert.deepEqual(
		filterTaskLinks(snapshot, 'alpha 贝塔', bodies, { scope: 'body' })
			.sections.subtask,
		[],
		'仅正文时标题里的 alpha 不算数',
	);
});

test('AND：caseSensitive / wholeWord 逐词生效', () => {
	const upper = createTask('Alpha 任务', {
		path: '3-任务/项目A/Upper.md',
	});
	const bodies = new Map([[upper.path, '正文写着 BETA']]);
	const snapshot = {
		sections: { subtask: [upper], input: [], output: [], outcome: [] },
	};

	assert.equal(
		filterTaskLinks(snapshot, 'Alpha BETA', bodies, { caseSensitive: true })
			.counts.subtask,
		1,
	);
	assert.equal(
		filterTaskLinks(snapshot, 'Alpha beta', bodies, { caseSensitive: true })
			.counts.subtask,
		0,
	);
	assert.equal(
		filterTaskLinks(snapshot, 'alpha BETA', bodies, { caseSensitive: true })
			.counts.subtask,
		0,
		'标题里的 Alpha 不该被小写词命中',
	);

	// 全词逐词：标题 `Foobar 说明` + 正文 `foo bar`
	const foobar = createTask('Foobar 说明', {
		path: '3-任务/项目A/Foobar 说明.md',
	});
	const wordBodies = new Map([[foobar.path, 'foo bar']]);
	const wordSnapshot = {
		sections: { subtask: [foobar], input: [], output: [], outcome: [] },
	};
	// 标题里 foobar 命中 foo、正文两个词都独立 → 两种口径都留下
	assert.equal(
		filterTaskLinks(wordSnapshot, 'foo bar', wordBodies).counts.subtask,
		1,
	);
	assert.equal(
		filterTaskLinks(wordSnapshot, 'foo bar', wordBodies, {
			wholeWord: true,
		}).counts.subtask,
		1,
		'正文里 foo / bar 都独立成词',
	);
	// 单词边界只对「卡住的那个词」生效：`foob` 是 `Foobar` 的前缀，
	// 子串口径命中标题，全词口径下左右邻居都是词字符 → 该词整体失败。
	assert.equal(
		filterTaskLinks(wordSnapshot, 'foob 说明', wordBodies).counts.subtask,
		1,
	);
	assert.equal(
		filterTaskLinks(wordSnapshot, 'foob 说明', wordBodies, {
			wholeWord: true,
		}).counts.subtask,
		0,
		'全词下 foob 在所有位置都不成立 → 整条不留',
	);
});

test('AND：全角空格与半角空格等价', () => {
	const { bodies, snapshot } = createAndFixture();
	assert.deepEqual(
		filterTaskLinks(snapshot, 'alpha\u3000贝塔', bodies).counts,
		filterTaskLinks(snapshot, 'alpha 贝塔', bodies).counts,
	);
	assert.deepEqual(
		filterTaskLinks(snapshot, '  alpha  贝塔  ', bodies).counts,
		filterTaskLinks(snapshot, 'alpha 贝塔', bodies).counts,
	);
});

test('回归：单词查询与改动前逐条一致；标点类查询仍按字面', () => {
	const { bodies, snapshot } = createAndFixture();
	assert.equal(
		filterTaskLinks(snapshot, 'alpha', bodies).counts.subtask,
		2,
		'Alpha 任务 + Alpha 独占',
	);
	assert.equal(filterTaskLinks(snapshot, '贝塔', bodies).counts.subtask, 2);
	assert.equal(filterTaskLinks(snapshot, '   ', bodies).counts.subtask, 3);

	const literal = createTask('c++ 手册', { path: '3-任务/项目A/cpp.md' });
	const literalSnapshot = {
		sections: { subtask: [literal], input: [], output: [], outcome: [] },
	};
	assert.equal(
		filterTaskLinks(literalSnapshot, 'c++', new Map()).counts.subtask,
		1,
	);
	assert.equal(
		filterTaskLinks(literalSnapshot, 'c++ 手册', new Map()).counts.subtask,
		1,
	);
	assert.equal(
		filterTaskLinks(literalSnapshot, 'c++ zzz', new Map()).counts.subtask,
		0,
	);
});

// 文件夹行（[[Plan-20261029-095917]] §二 / §五 S2）。
function entry(path) {
	return { path, title: path.split('/').pop() ?? path, subPath: path.replace(/\.md$/i, ''), kind: 'task' };
}

test('叶子文件夹：三种路径形态', () => {
	assert.equal(getLeafFolderName('2-输出/卡片笔记/如何做.md'), '卡片笔记');
	// 直接位于分类根下 → 分类根名本身就是叶子（§2.3 边界 1，无需特判）
	assert.equal(getLeafFolderName('2-输出/AI Coding.md'), '2-输出');
	assert.equal(getLeafFolderName('crop-top.png'), '');
});

test('叶子文件夹：多级目录只取最末一段，非 md 一视同仁', () => {
	assert.equal(
		getLeafFolderName('4-成果/IOTO Task Center/Report/Report-1.md'),
		'Report',
	);
	assert.equal(getLeafFolderName('0-辅助/附件/shape-up.pdf'), '附件');
});

test('文件夹行：同值隐藏 / 多值显示', () => {
	const same = [
		entry('4-成果/P/Report/Report-1.md'),
		entry('4-成果/P/Report/Report-2.md'),
	];
	assert.equal(buildTaskLinkFolderView(same).show, false);

	const mixed = [...same, entry('4-成果/P/Plan/Plan-1.md')];
	const view = buildTaskLinkFolderView(mixed);
	assert.equal(view.show, true);
	assert.equal(view.labels.get('4-成果/P/Plan/Plan-1.md'), 'Plan');
	assert.equal(view.labels.get('4-成果/P/Report/Report-1.md'), 'Report');
});

test('文件夹行：vault 根文件不参与去重', () => {
	const view = buildTaskLinkFolderView([
		entry('2-输出/卡片笔记/a.md'),
		entry('2-输出/卡片笔记/b.md'),
		entry('c.md'),
	]);
	assert.equal(view.show, false); // 非空标签只有一种 → 隐藏
	assert.equal(view.labels.get('c.md'), '');
});

test('文件夹行：空条目集与唯一条目都不显示', () => {
	assert.equal(buildTaskLinkFolderView([]).show, false);
	const single = buildTaskLinkFolderView([entry('2-输出/卡片笔记/a.md')]);
	assert.equal(single.show, false);
	assert.equal(single.labels.get('2-输出/卡片笔记/a.md'), '卡片笔记');
});

test('文件夹行：同名笔记不同目录时显示并可消歧', () => {
	const view = buildTaskLinkFolderView([
		entry('4-成果/P/Report/同名.md'),
		entry('4-成果/P/Plan/同名.md'),
	]);
	assert.equal(view.show, true);
	assert.equal(view.labels.get('4-成果/P/Report/同名.md'), 'Report');
	assert.equal(view.labels.get('4-成果/P/Plan/同名.md'), 'Plan');
});

// ---------------------------------------------------------------------------
// 泛型过滤（[[Plan-20261220-074922]] §4.5）：项目笔记窗口的 4 类配置复用。
// ---------------------------------------------------------------------------

test('泛型过滤：4 类输入结果恰好 4 键且计数正确', () => {
	const categories = ['input', 'output', 'outcome', 'task'];
	const sections = {
		input: [
			{
				path: '1-输入/a.md',
				title: 'Alpha',
				subPath: '1-输入/a',
				kind: 'note',
			},
		],
		output: [],
		outcome: [],
		task: [
			{
				path: '3-任务/P/t.md',
				title: 'Beta',
				subPath: '3-任务/P/t',
				kind: 'task',
			},
		],
	};
	const result = filterLinkSections(sections, categories, '', new Map());
	assert.deepEqual(Object.keys(result.sections).sort(), [...categories].sort());
	assert.deepEqual(Object.keys(result.counts).sort(), [...categories].sort());
	assert.equal(result.counts.input, 1);
	assert.equal(result.counts.task, 1);
	assert.equal(result.counts.output, 0);
	assert.equal(result.counts.outcome, 0);
});

test('泛型过滤：空查询只按标题返回，不依赖正文', () => {
	const categories = ['input', 'output', 'outcome', 'task'];
	const sections = {
		input: [
			{
				path: '1-输入/a.md',
				title: 'Alpha',
				subPath: '1-输入/a',
				kind: 'note',
			},
			{
				path: '1-输入/b.md',
				title: 'Beta',
				subPath: '1-输入/b',
				kind: 'note',
			},
		],
		output: [],
		outcome: [],
		task: [],
	};
	const empty = filterLinkSections(sections, categories, '', new Map());
	assert.equal(empty.counts.input, 2);
	const titled = filterLinkSections(sections, categories, 'alpha', new Map());
	assert.equal(titled.counts.input, 1);
	assert.deepEqual(
		titled.sections.input.map((entry) => entry.path),
		['1-输入/a.md'],
	);
});

test('泛型归因：4 类配置下正确归因', () => {
	const categories = ['input', 'output', 'outcome', 'task'];
	const sections = {
		input: [],
		output: [],
		outcome: [],
		task: [
			{
				path: '3-任务/P/Titled.md',
				title: 'Titled',
				subPath: '3-任务/P/Titled',
				kind: 'task',
			},
		],
	};
	const bodies = new Map([['3-任务/P/Titled.md', 'alpha 正文']]);
	const hints = findRelaxHintsForCategories(
		sections,
		categories,
		'alpha',
		bodies,
		{ scope: 'title' },
		'task',
	);
	assert.deepEqual(hints, [{ relax: 'scope', count: 1 }]);
});

test('toTaskLinkEntry：带出任务 mtime/ctime（含 0），未提供时不写键', () => {
	const task = createTask('项目A-子任务', {});
	task.mtime = 1700000000000;
	task.ctime = 0;
	const entry = toTaskLinkEntry(task, false);
	assert.equal(entry.mtime, 1700000000000);
	assert.equal(entry.ctime, 0);

	const minimal = { title: '最小', path: '3-任务/项目A/最小.md' };
	const legacy = toTaskLinkEntry(minimal, false);
	assert.equal(Object.hasOwn(legacy, 'mtime'), false);
	assert.equal(Object.hasOwn(legacy, 'ctime'), false);
});

test('matchesEntryWithoutBody：标题 / 别名 / 外链文本满足全部词才算命中', () => {
	const entry = {
		path: '3-任务/P/任务.md',
		title: '任务标题',
		subPath: '3-任务/P/任务',
		kind: 'task',
		alias: '任务别名',
	};
	const compiled = (tokens, options = {}) => compileSearchTokens(tokens, options);
	assert.equal(matchesEntryWithoutBody(entry, compiled(['任务'])), true);
	assert.equal(matchesEntryWithoutBody(entry, compiled(['别名'])), true);
	assert.equal(matchesEntryWithoutBody(entry, compiled(['标题', '别名'])), true);
	// 任一 token 只在正文里才能命中 → 不满足（需读正文）
	assert.equal(matchesEntryWithoutBody(entry, compiled(['标题', '正文'])), false);
	// 空词 / 仅正文范围：元数据恒不满足
	assert.equal(matchesEntryWithoutBody(entry, compiled([])), false);
	assert.equal(
		matchesEntryWithoutBody(entry, compiled(['标题'], { scope: 'body' }), {
			scope: 'body',
		}),
		false,
	);
	// wholeWord 沿用同一判据：前缀片段不命中，独立词命中
	const wordEntry = {
		path: '3-任务/P/word.md',
		title: 'foobar foo',
		subPath: '3-任务/P/word',
		kind: 'task',
	};
	assert.equal(
		matchesEntryWithoutBody(
			wordEntry,
			compiled(['foo'], { wholeWord: true }),
		),
		true,
	);
	assert.equal(
		matchesEntryWithoutBody(
			wordEntry,
			compiled(['foob'], { wholeWord: true }),
		),
		false,
	);
});

test('matchesEntryWithoutBody：外链条目连 subtitle 与完整 URL 一起可搜', () => {
	const external = {
		path: 'https://example.com/docs/page',
		title: 'Example Docs',
		subPath: 'https://example.com/docs/page',
		kind: 'external',
		subtitle: 'example.com',
	};
	const compiled = compileSearchTokens(['example', 'page']);
	assert.equal(matchesEntryWithoutBody(external, compiled), true);
	assert.equal(
		matchesEntryWithoutBody(external, compileSearchTokens(['page'])),
		true,
	);
	assert.equal(
		matchesEntryWithoutBody(external, compileSearchTokens(['missing'])),
		false,
	);
});
