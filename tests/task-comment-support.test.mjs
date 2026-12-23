import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// Plan-20261224-062639：任务条目支持 Markdown / Obsidian 注释语法（D1–D5）回归锁。
const jiti = createJiti(import.meta.url, { moduleCache: false });
const {
	stripCommentContentFromLine,
	maskCommentsInText,
	parseSections,
	parseChecklistItems,
	markAllChecklistItemsDone,
	replaceTaskBody,
	toggleTaskMarker,
	markTaskLineDone,
	splitTaskLine,
} = await jiti.import('../src/tasks-center/note-structure.ts');
const {
	getTaskFileStatusFromContent,
	getIncompleteChecklistItemsFromContent,
} = await jiti.import('../src/tasks-center/data.ts');
const { matchesTaskQuery } = await jiti.import(
	'../src/views/ioto-task/task-query-filter.ts',
);
const { shouldForceExpand } = await jiti.import(
	'../src/views/ioto-task/continuation-fold.ts',
);
const { mapRenderedPrefixToSource } = await jiti.import(
	'../src/views/ioto-task/click-caret.ts',
);
const { sanitizePolishedText, validatePolishedText } = await jiti.import(
	'../src/views/ioto-task/task-polish-output.ts',
);
const { buildPolishPrompt } = await jiti.import(
	'../src/views/ioto-task/task-polish-prompt.ts',
);

/* ------------------------------------------------------------------ *
 * P0-1 扫描器与 parseSections
 * ------------------------------------------------------------------ */

test('注释条目解析：HTML / Obsidian / 行内代码内的同形文本全部保留原文', () => {
	const html = parseChecklistItems('- [ ] 前<!-- 隐藏 -->后')[0];
	assert.ok(html);
	assert.equal(html.text, '前<!-- 隐藏 -->后');
	assert.equal(html.rawText, ' 前<!-- 隐藏 -->后');

	const obs = parseChecklistItems('- [ ] 前%% 注释 %%后')[0];
	assert.equal(obs.text, '前%% 注释 %%后');

	const inlineHtml = parseChecklistItems(
		'- [ ] 前 `<!-- 行内代码 -->` 后',
	)[0];
	assert.equal(inlineHtml.text, '前 `<!-- 行内代码 -->` 后');

	const inlineObs = parseChecklistItems('- [ ] 代码 `%%` 尾')[0];
	assert.equal(inlineObs.text, '代码 `%%` 尾');
});

test('stripCommentContentFromLine：masked 等长、commentRanges 精确切回注释原文', () => {
	const cases = [
		{ line: '- [ ] 前<!-- x -->后%% y %%尾', state: { inObsidianComment: false, inHtmlComment: false } },
		{ line: '仍在注释里 --> 后', state: { inObsidianComment: false, inHtmlComment: true } },
		{ line: '仍在 %% 注释里', state: { inObsidianComment: true, inHtmlComment: false } },
		{ line: '未闭合 <!-- 到行尾', state: { inObsidianComment: false, inHtmlComment: false } },
		{ line: '- [ ] `<!--` %%真%%', state: { inObsidianComment: false, inHtmlComment: false } },
	];
	for (const { line, state } of cases) {
		const scanned = stripCommentContentFromLine(line, state);
		assert.equal(scanned.masked.length, line.length, line);
		for (const range of scanned.commentRanges) {
			assert.ok(range.start >= 0 && range.end <= line.length);
			assert.ok(range.end > range.start);
		}
		const rebuiltMasked = line
			.split('')
			.map((ch, i) =>
				scanned.commentRanges.some((r) => i >= r.start && i < r.end)
					? ' '
					: ch,
			)
			.join('');
		assert.equal(scanned.masked, rebuiltMasked);
	}
});

test('stripCommentContentFromLine：双反引号、不等长反引号与未闭合反引号口径', () => {
	// 双反引号内含单反引号与 <!-- 均不开启注释
	const doubleTick = stripCommentContentFromLine(
		'`` ` <!-- 样例 --> `` 后<!--真-->尾',
		{ inObsidianComment: false, inHtmlComment: false },
	);
	assert.equal(doubleTick.nextInHtmlComment, false);
	assert.equal(doubleTick.commentRanges.length, 1);
	assert.equal(doubleTick.sanitized, '`` ` <!-- 样例 --> `` 后尾');

	// 单反引号不能闭合双反引号：`` `a` <!-- 仍在代码内 --> `` 外层未闭合段里的 ` 另算
	const uneven = stripCommentContentFromLine(
		'`` ` `` <!-- 真注释 -->',
		{ inObsidianComment: false, inHtmlComment: false },
	);
	assert.equal(uneven.sanitized, '`` ` `` ');

	// 未闭合反引号按 CommonMark 字面量处理，后面的 <!-- 仍是真注释
	const unclosed = stripCommentContentFromLine('前 ` 后 <!-- 注释 -->', {
		inObsidianComment: false,
		inHtmlComment: false,
	});
	assert.equal(unclosed.nextInHtmlComment, false);
	assert.equal(unclosed.sanitized, '前 ` 后 ');
});

test('跨行注释不产出伪任务，闭合行与后续真任务正常识别', () => {
	const content = [
		'- [ ] 真一',
		'<!--',
		'- [ ] 被 HTML 注释的伪任务',
		'结束 -->',
		'%%',
		'- [ ] 被 Obsidian 注释的伪任务',
		'%%',
		'<!--',
		'跨行',
		'--> - [ ] 闭合后同行真任务',
		'- [ ] 真二',
	].join('\n');
	const items = parseChecklistItems(content, { includeEmpty: true });
	assert.deepEqual(
		items.map((item) => item.text),
		['真一', '闭合后同行真任务', '真二'],
	);

	const lineEndComment = parseChecklistItems('结束 --> - [ ] 同行真任务');
	assert.equal(lineEndComment.length, 0); // 非注释闭合上下文里 --> 只是字面文本，行首非列表符
});

test('围栏连带 bug 回归：围栏内未闭合 <!-- / %% 与 info string %% 不吞后续标题和任务', () => {
	for (const openInside of ['<!-- 未闭合', '%% 未闭合']) {
		const content = [
			'```text %% info',
			openInside,
			'- [ ] 代码里的伪任务',
			'```',
			'# 后面的标题',
			'- [ ] 后续真任务',
		].join('\n');
		const sections = parseSections(content);
		assert.deepEqual(
			sections
				.filter((s) => s.level > 0)
				.map((s) => [s.level, s.title]),
			[[1, '后面的标题']],
		);
		assert.deepEqual(
			parseChecklistItems(content).map((i) => i.text),
			['后续真任务'],
		);
	}
});

test('标题解析：保留注释与行内代码原文；纯注释里的 # 不算标题', () => {
	const content = [
		'# 标题 `<!-- 示例 -->` 尾',
		'# 标题2 %%注%% 尾',
		'%% # 注释里的标题 %%',
		'<!--',
		'# 跨行注释标题',
		'-->',
		'# 中 <!-- 注释 --> 尾',
		'## 尾 <!-- 注释 -->',
	].join('\n');
	const sections = parseSections(content);
	assert.deepEqual(
		sections.filter((s) => s.level > 0).map((s) => s.title),
		['标题 `<!-- 示例 -->` 尾', '标题2 %%注%% 尾', '中 <!-- 注释 --> 尾', '尾'],
	);
});

test('maskCommentsInText：跨行注释打空格，围栏内容原样保留', () => {
	const input = '前<!-- 隐\n藏 -->后\n```\n<!--代码-->\n```\n%%注%%尾';
	const masked = maskCommentsInText(input);
	assert.equal(masked.split('\n')[0], '前' + ' '.repeat(6));
	assert.equal(masked.split('\n')[1], ' '.repeat(5) + '后');
	assert.equal(masked.length, input.length);
	assert.ok(!masked.includes('隐'));
	assert.ok(masked.includes('<!--代码-->'));
	assert.ok(masked.endsWith('    尾'));
});

/* ------------------------------------------------------------------ *
 * P0-2 控制项跳过注释与行内代码（D2）
 * ------------------------------------------------------------------ */

test('注释与行内代码里的控制项不生效、不剥离', () => {
	const item = parseChecklistItems(
		'- [ ] 任务 <!-- #ioto/pin --> %% #ioto/turns/5 %% `#ioto/pin` `depends：[[X]]` <!-- depends：[[Y]] --> #ioto/turns/3',
	)[0];
	assert.ok(item);
	assert.deepEqual(item.controls, [
		{ kind: 'turns', raw: '#ioto/turns/3', value: 3 },
	]);
	assert.ok(item.text.includes('<!-- #ioto/pin -->'));
	assert.ok(item.text.includes('%% #ioto/turns/5 %%'));
	assert.ok(item.text.includes('`#ioto/pin`'));
	assert.ok(item.text.includes('`depends：[[X]]`'));
	assert.ok(item.text.includes('<!-- depends：[[Y]] -->'));
	assert.ok(!item.text.includes('turns/3'));
});

/* ------------------------------------------------------------------ *
 * P0-3 / P0-5 写回与编辑原语无损往返
 * ------------------------------------------------------------------ */

test('写回无损往返矩阵：未改正文逐字节相等，勾选/完成保留注释', () => {
	const lines = [
		'- [ ] 普通 HTML 注释 <!-- 用户注 --> 尾',
		'- [ ] Obsidian %% 用户注 %% 尾',
		'- [ ] 混合 <!-- a --> 与 %% b %% 中 %% c %%',
		'- [ ] 行内代码 `<!-- 样例 -->` 与 `%%`',
		'- [ ] 注释控制 <!-- #ioto/pin --> 真控制 #ioto/turns/3',
		'  - [ ] 两空格缩进 <!-- 注 -->',
		'\t- [ ] Tab 缩进 %% 注 %%',
		'1. [ ] 有序列表 <!-- 注 --> 正文 #ioto/pin',
	];
	for (const line of lines) {
		const items = parseChecklistItems(line, { includeEmpty: true });
		assert.equal(items.length, 1, line);
		assert.equal(replaceTaskBody(line, items[0].text), line, line);
		const toggled = toggleTaskMarker(line);
		assert.ok(toggled);
		const commentPart = line.match(/<!--[\s\S]*?-->|%%[\s\S]*?%%/)?.[0] ?? '';
		if (commentPart) assert.ok(toggled.includes(commentPart), toggled);
		if (line.includes('[ ]')) {
			const done = markTaskLineDone(line);
			assert.ok(done, line);
			if (commentPart) {
				assert.ok(done.includes(commentPart), done);
			}
		}
	}
});

test('CRLF 正文：parseChecklistItems 与 replaceTaskBody 均保留 \\r 与注释', () => {
	const content = '- [ ] 甲 <!-- 注 -->\r\n- [ ] 乙 %% 注 %%\r\n';
	const items = parseChecklistItems(content);
	assert.deepEqual(items.map((i) => i.text), ['甲 <!-- 注 -->', '乙 %% 注 %%']);
	const physical = content.split('\n');
	assert.equal(replaceTaskBody(physical[0], items[0].text), physical[0]);
	assert.equal(replaceTaskBody(physical[1], items[1].text), physical[1]);
});

test('改动可见正文：注释留在正文，真控制项归位且不复制注释内控制项', () => {
	const line = '- [ ] 旧正文 <!-- #ioto/pin --> 中 %% #ioto/turns/5 %% #ioto/turns/3';
	const next = replaceTaskBody(line, '新正文 <!-- #ioto/pin -->');
	assert.equal(
		next,
		'- [ ] 新正文 <!-- #ioto/pin --> #ioto/turns/3',
	);
	const parts = splitTaskLine(next);
	assert.ok(parts);
	assert.deepEqual(
		parts.controls.map((c) => c.kind),
		['turns'],
	);

	// 空任务语义：只含注释的行在 includeEmpty:false 下视为空，true 下产出卡片
	assert.equal(parseChecklistItems('- [ ] <!-- 仅注释 -->').length, 0);
	assert.equal(
		parseChecklistItems('- [ ] <!-- 仅注释 -->', { includeEmpty: true }).length,
		1,
	);
});

/* ------------------------------------------------------------------ *
 * P0-4 data.ts 老路径
 * ------------------------------------------------------------------ */

test('data.ts 老路径：选中偏移精确、仅注释任务不进列表/统计/批量完成', () => {
	const content = [
		'- [ ] 前<!--x-->后',
		'- [ ] <!-- 仅注释 -->',
		'%%',
		'- [ ] 多行注释里的伪任务',
		'%%',
	].join('\n');
	const incomplete = getIncompleteChecklistItemsFromContent(content);
	assert.equal(incomplete.length, 1);
	assert.equal(incomplete[0]?.lineText, '- [ ] 前<!--x-->后');
	assert.equal(incomplete[0]?.text, '前 后');
	const start = incomplete[0]?.selectionStartCh ?? -1;
	const end = incomplete[0]?.selectionEndCh ?? -1;
	assert.equal((incomplete[0]?.lineText ?? '').slice(start, end), '前<!--x-->后');

	const status = getTaskFileStatusFromContent(content);
	assert.equal(status.totalTaskCount, 1);

	const marked = markAllChecklistItemsDone(content);
	assert.equal(marked.changedLines.length, 1);
	const nextLines = marked.content.split('\n');
	assert.equal(nextLines[0], '- [x] 前<!--x-->后');
	assert.equal(nextLines[1], '- [ ] <!-- 仅注释 -->');
	assert.equal(nextLines[3], '- [ ] 多行注释里的伪任务');
});

/* ------------------------------------------------------------------ *
 * P1-1 搜索过滤与续行强制展开（D4）
 * ------------------------------------------------------------------ */

test('搜索过滤：只匹配可见正文，行内代码可见文本可召回', () => {
	assert.equal(matchesTaskQuery('前<!-- 隐藏 -->后', undefined, ['隐藏']), false);
	assert.equal(matchesTaskQuery('前%% 隐词 %%后', undefined, ['隐词']), false);
	assert.equal(matchesTaskQuery('前<!-- 隐藏 -->后', undefined, ['前后']), false);
	assert.equal(matchesTaskQuery('前<!-- 隐藏 -->后', undefined, ['前']), true);
	assert.equal(matchesTaskQuery('`<!-- 代码词 -->`', undefined, ['代码词']), true);
	assert.equal(matchesTaskQuery('普通正文', '<!-- 续行隐词 -->', ['续行隐词']), false);
	assert.equal(matchesTaskQuery('普通正文', '可见续行词', ['续行词']), true);

	assert.equal(
		shouldForceExpand({
			continuation: '续行 %% 暗号 %% 正文',
			queryTokens: ['暗号'],
		}),
		false,
	);
	assert.equal(
		shouldForceExpand({
			continuation: '续行 %% 注 %% 暗号',
			queryTokens: ['暗号'],
		}),
		true,
	);
});

/* ------------------------------------------------------------------ *
 * P1-2 点击落点 HTML 注释映射
 * ------------------------------------------------------------------ */

test('点击落点：HTML 注释映射精确，行内代码内 <!-- 按字面代码处理', () => {
	const s1 = '前<!-- 注释 -->后';
	assert.equal(
		mapRenderedPrefixToSource(s1, '前后', 2),
		s1.indexOf('后') + 1,
	);
	const mid = mapRenderedPrefixToSource(s1, '前后', 1);
	assert.ok(mid === 1 || mid === s1.indexOf('后'), `mid=${mid}`); // 落点不能落进注释内部

	const s2 = '<!-- 注 -->前';
	assert.equal(mapRenderedPrefixToSource(s2, '前', 1), s2.indexOf('前') + 1);

	const s3 = '`<!--` 后';
	assert.equal(
		mapRenderedPrefixToSource(s3, '<!-- 后', '<!-- '.length),
		s3.indexOf('后'),
	);

	// 未闭合 <!-- 回退 complexAt/null，不错位
	assert.equal(mapRenderedPrefixToSource('前<!-- 未闭合', '前', 1), 1);
});

/* ------------------------------------------------------------------ *
 * P1-3 润色保留用户注释、只清洗新增包装（D3）
 * ------------------------------------------------------------------ */

test('润色：带 originalBody 时按配额保留原注释与注释内控制项，剥新增/超额', () => {
	const original = '任务 <!-- 用户注 --> 与 %% 用户 %% <!-- #ioto/pin -->';
	const kept = sanitizePolishedText(
		'润色后的任务 <!-- 用户注 --> 与 %% 用户 %% <!-- #ioto/pin -->',
		{ originalBody: original },
	);
	assert.equal(
		kept.text,
		'润色后的任务 <!-- 用户注 --> 与 %% 用户 %% <!-- #ioto/pin -->',
	);
	assert.equal(kept.flags.controlsRemoved, false);

	const withExtra = sanitizePolishedText(
		'润色后的任务 <!-- 用户注 --> <!-- 模型新增 -->',
		{ originalBody: '任务 <!-- 用户注 -->' },
	);
	assert.equal(withExtra.text, '润色后的任务 <!-- 用户注 -->');
	assert.equal(withExtra.flags.controlsRemoved, true);

	const missing = sanitizePolishedText('只改写了正文', {
		originalBody: '原正文 <!-- A --> %% B %%',
	});
	assert.equal(missing.text, '只改写了正文 <!-- A --> %% B %%');
	assert.equal(missing.flags.controlsRemoved, false);

	const duplicated = sanitizePolishedText(
		'正文 <!-- 留 --> <!-- 留 --> %% 留2 %% %% 留2 %% %% 留2 %%',
		{ originalBody: '原文 <!-- 留 --> %% 留2 %%' },
	);
	// 注意：第二段 <!-- 留 --> 与第一段相邻，被剥后折叠为空格，配额内各留 1 次
	assert.equal(duplicated.text, '正文 <!-- 留 --> %% 留2 %%');
	assert.equal(duplicated.flags.controlsRemoved, true);
});

test('润色：注释内 @[[A]] 不触发重复补交付物；非注释区 #ioto/* 仍剥；长度不计注释', () => {
	const original = '任务 <!-- 参考 @[[A]] --> 正文 #ioto/pin';
	const result = sanitizePolishedText('润色正文 <!-- 参考 @[[A]] --> #ioto/lite', {
		originalBody: original,
	});
	assert.ok(!result.text.includes('lite'));
	assert.ok(result.text.includes('<!-- 参考 @[[A]] -->'));
	assert.equal(
		result.text.match(/@\[\[A\]\]/g)?.length ?? 0,
		1,
		`不应额外补 @[[A]]：${result.text}`,
	);
	assert.equal(result.flags.controlsRemoved, true);
	// originalBody 里 #ioto/pin 也是原正文真实控制项，但 sanitize 只按原文注释配额、不保留注释外控制项

	const longComment = `正文 <!-- ${'长'.repeat(600)} -->`;
	const validated = validatePolishedText({
		originalBody: '原文 <!-- ' + '长'.repeat(600) + ' -->',
		cleaned: longComment,
	});
	assert.equal(validated.ok, true, JSON.stringify(validated));

	// 不传 originalBody 的旧纯清洗行为不变（HTML 注释全剥）
	const pure = sanitizePolishedText('整理要点 <!-- note --> #ioto/lite');
	assert.equal(pure.text, '整理要点');
	assert.equal(pure.flags.controlsRemoved, true);
});

test('润色 prompt 明确要求保留 HTML 与 Obsidian 注释', () => {
	const prompt = buildPolishPrompt('正文 <!-- 注 --> %% 注 %%');
	assert.ok(prompt.includes('注释'));
	assert.ok(prompt.includes('<!-- ... -->'));
	assert.ok(prompt.includes('%% ... %%'));
});
