import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 任务块共享落点纯函数（[[Plan-20261217-213823]] §4.2）。
// task-insertion → primary-section 间接依赖 obsidian 运行时，按既有惯例 alias。
const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});
const { quoteYamlString } = await jiti.import(
	'../src/tasks-center/frontmatter-properties.ts',
);
const { PRIMARY_SECTION_PROPERTY } = await jiti.import(
	'../src/tasks-center/primary-section.ts',
);
const {
	computeTaskBlockInsertion,
	applyTaskInsertion,
	isTaskInsertionInsideSection,
} = await jiti.import('../src/tasks-center/task-insertion.ts');
const { parseSections } = await jiti.import(
	'../src/tasks-center/note-structure.ts',
);

const OPTIONS = { tasksSectionTitle: '任务' };
const NEW_TASK = '- [ ] 新任务';

function withPrimaryMark(title, body) {
	return `---\n${PRIMARY_SECTION_PROPERTY}: ${quoteYamlString(title)}\n---\n${body}`;
}

test('主任务区命中：新任务落在主任务区末尾且 newStartLine 指向新行', () => {
	const content = withPrimaryMark(
		'任务',
		'# 笔记\n\n## 任务\n- [ ] 已有\n\n## 其他\n正文\n',
	);
	const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'primary-ok');

	const after = applyTaskInsertion(content, plan);
	assert.equal(after.split('\n')[plan.newStartLine], NEW_TASK);
	const lines = after.split('\n');
	const newIndex = lines.indexOf(NEW_TASK);
	const nextSectionIndex = lines.indexOf('## 其他');
	assert.ok(newIndex > 0 && newIndex < nextSectionIndex);
});

test('主任务区标记存在但找不到同名节：fail-open 继续走兜底落点并回传标题', () => {
	const content = withPrimaryMark('不存在的主任务区', '# 任务\n- [ ] 甲\n');
	const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'primary-missing');
	assert.equal(plan.primaryMissingTitle, '不存在的主任务区');

	const after = applyTaskInsertion(content, plan);
	assert.equal(after.split('\n')[plan.newStartLine], NEW_TASK);
	assert.ok(after.indexOf(NEW_TASK) > after.indexOf('- [ ] 甲'));
});

test('末条任务之后：跨过续行插入到续行之后', () => {
	const content = '# 任务\n- [ ] 甲\n- [ ] 末条\n  续行内容\n\n尾部正文\n';
	const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'last-task');
	assert.equal(plan.insertAfterContinuations, true);

	const lines = applyTaskInsertion(content, plan).split('\n');
	assert.equal(lines[plan.newStartLine], NEW_TASK);
	assert.deepEqual(lines.slice(1, 7), [
		'- [ ] 甲',
		'- [ ] 末条',
		'  续行内容',
		NEW_TASK,
		'',
		'尾部正文',
	]);
});

test('无任务且有任务节：插到任务节标题下一行', () => {
	const content = '# 任务\n正文';
	const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'tasks-section');

	const lines = applyTaskInsertion(content, plan).split('\n');
	assert.equal(plan.newStartLine, 1);
	assert.equal(lines[plan.newStartLine], NEW_TASK);
	assert.deepEqual(lines, ['# 任务', NEW_TASK, '正文']);
});

test('无任务且无任务节（空文件）：文末新建任务节', () => {
	const plan = computeTaskBlockInsertion('', [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'new-section');

	const lines = applyTaskInsertion('', plan).split('\n');
	assert.equal(plan.newStartLine, 1);
	assert.equal(lines[plan.newStartLine], NEW_TASK);
	assert.deepEqual(lines, ['# 任务', NEW_TASK]);
});

test('无任务且无任务节（末行为空行）：复用末行空行作分隔，不产生双空行', () => {
	const content = '# 笔记\n';
	const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'new-section');

	const lines = applyTaskInsertion(content, plan).split('\n');
	assert.equal(lines[plan.newStartLine], NEW_TASK);
	assert.deepEqual(lines, ['# 笔记', '', '# 任务', NEW_TASK]);
});

test('无任务且无任务节（末行非空）：追加空行 + 任务节 + 新任务', () => {
	const content = '# 笔记';
	const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'new-section');

	const lines = applyTaskInsertion(content, plan).split('\n');
	assert.equal(plan.newStartLine, 3);
	assert.equal(lines[plan.newStartLine], NEW_TASK);
	assert.deepEqual(lines, ['# 笔记', '', '# 任务', NEW_TASK]);
});


/* ------------------------------------------------------------------ *
 * 节内判定：isTaskInsertionInsideSection（[[Plan-20270101-220500]] S3）
 * ------------------------------------------------------------------ */

function sectionByTitle(content, title) {
	const section = parseSections(content).find((item) => item.title === title);
	assert.ok(section, `未找到节：${title}`);
	return section;
}

test('节内判定（last-task）：末条任务在任务节内 → 仅该节判真', () => {
	const content = [
		'# 目标',
		'目标内容',
		'',
		'# 任务',
		'',
		'- [ ] 甲',
		'- [ ] 乙',
		'',
		'# 复盘',
		'复盘内容',
	].join('\n');
	const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'last-task');
	assert.equal(
		isTaskInsertionInsideSection(sectionByTitle(content, '任务'), plan),
		true,
	);
	assert.equal(
		isTaskInsertionInsideSection(sectionByTitle(content, '目标'), plan),
		false,
	);
	assert.equal(
		isTaskInsertionInsideSection(sectionByTitle(content, '复盘'), plan),
		false,
	);
});

test('节内判定（last-task）：末条任务在另一节 → 聚焦任务节判假', () => {
	const content = ['# 任务', '', '# 复盘', '- [ ] 甲'].join('\n');
	const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'last-task');
	assert.equal(
		isTaskInsertionInsideSection(sectionByTitle(content, '任务'), plan),
		false,
	);
	assert.equal(
		isTaskInsertionInsideSection(sectionByTitle(content, '复盘'), plan),
		true,
	);
});

test('节内判定（primary-ok 有内容）：段落结尾 newStartLine 可达 endLine+2 仍判节内', () => {
	const content = withPrimaryMark(
		'任务',
		'# 任务\n段落正文\n# 其他\n内容\n',
	);
	const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'primary-ok');
	const primary = sectionByTitle(content, '任务');
	assert.equal(plan.newStartLine, primary.endLine + 2);
	assert.equal(isTaskInsertionInsideSection(primary, plan), true);
	assert.equal(
		isTaskInsertionInsideSection(sectionByTitle(content, '其他'), plan),
		false,
	);
});

test('节内判定（primary-ok 空主任务区）：edit.startLine === section.startLine 判真', () => {
	const content = withPrimaryMark('任务', '# 任务\n\n# 其他\n内容\n');
	const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'primary-ok');
	const primary = sectionByTitle(content, '任务');
	assert.equal(plan.edit.startLine, primary.startLine);
	assert.equal(isTaskInsertionInsideSection(primary, plan), true);
	assert.equal(
		isTaskInsertionInsideSection(sectionByTitle(content, '其他'), plan),
		false,
	);
});

test('节内判定（tasks-section）：聚焦任务节判真，其它节判假', () => {
	const content = '# 任务\n正文\n# 复盘\n无任务\n';
	const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'tasks-section');
	assert.equal(
		isTaskInsertionInsideSection(sectionByTitle(content, '任务'), plan),
		true,
	);
	assert.equal(
		isTaskInsertionInsideSection(sectionByTitle(content, '复盘'), plan),
		false,
	);
});

test('节内判定（new-section）：edit.startLine 落在末节区间内仍判假', () => {
	const content = '# 目标\n内容';
	const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'new-section');
	const lastSection = sectionByTitle(content, '目标');
	assert.ok(
		plan.edit.startLine >= lastSection.startLine &&
			plan.edit.startLine <= lastSection.endLine,
	);
	assert.equal(isTaskInsertionInsideSection(lastSection, plan), false);
});

test('节内判定（primary-missing 兜底 new-section）：kind 被改写仍判假', () => {
	const content = withPrimaryMark('不存在', '# 目标\n内容');
	const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'primary-missing');
	assert.equal(
		isTaskInsertionInsideSection(sectionByTitle(content, '目标'), plan),
		false,
	);
});

test('节内判定（primary-missing 兜底 last-task）：末条任务在任务节内判真', () => {
	const content = withPrimaryMark('不存在', '# 任务\n- [ ] 甲\n# 复盘\n');
	const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'primary-missing');
	assert.equal(
		isTaskInsertionInsideSection(sectionByTitle(content, '任务'), plan),
		true,
	);
});

/* ------------------------------------------------------------------ *
 * 外部写盘保留聚焦态判定：shouldPreserveSectionZoomOnExternalWrite
 * （[[Research-20270101-222155]] §3.1 / [[Plan-20270101-222555]] S4）
 * ------------------------------------------------------------------ */

const {
	shouldPreserveSectionZoomOnExternalWrite,
} = await jiti.import('../src/tasks-center/task-insertion.ts');
const { resolveSectionZoomTarget } = await jiti.import(
	'../src/views/ioto-task/task-view-section-zoom.ts',
);

const NO_MARK_CONTENT = [
	'# 目标',
	'目标内容',
	'',
	'# 任务',
	'',
	'- [ ] 甲',
	'- [ ] 乙',
	'',
	'# 复盘',
	'复盘内容',
].join('\n');

test('外部写盘保留判定：未聚焦（zoomLine=null）一律判假', () => {
	const plan = computeTaskBlockInsertion(NO_MARK_CONTENT, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'last-task');
	assert.equal(
		shouldPreserveSectionZoomOnExternalWrite(NO_MARK_CONTENT, null, plan),
		false,
	);
});

test('外部写盘保留判定：level 0 引导区 / 不存在的行号判假', () => {
	const plan = computeTaskBlockInsertion(NO_MARK_CONTENT, [NEW_TASK], OPTIONS);
	assert.equal(
		shouldPreserveSectionZoomOnExternalWrite(NO_MARK_CONTENT, 0, plan),
		false,
	);
	assert.equal(
		shouldPreserveSectionZoomOnExternalWrite(NO_MARK_CONTENT, 999, plan),
		false,
	);
});

test('外部写盘保留判定（last-task）：聚焦任务节保持，其它节退出', () => {
	const plan = computeTaskBlockInsertion(NO_MARK_CONTENT, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'last-task');
	assert.equal(
		shouldPreserveSectionZoomOnExternalWrite(
			NO_MARK_CONTENT,
			sectionByTitle(NO_MARK_CONTENT, '任务').startLine,
			plan,
		),
		true,
	);
	assert.equal(
		shouldPreserveSectionZoomOnExternalWrite(
			NO_MARK_CONTENT,
			sectionByTitle(NO_MARK_CONTENT, '目标').startLine,
			plan,
		),
		false,
	);
	assert.equal(
		shouldPreserveSectionZoomOnExternalWrite(
			NO_MARK_CONTENT,
			sectionByTitle(NO_MARK_CONTENT, '复盘').startLine,
			plan,
		),
		false,
	);
});

test('外部写盘保留判定（primary-ok 有内容）：聚焦主任务区保持，其它节退出', () => {
	const content = withPrimaryMark(
		'任务',
		'# 任务\n段落正文\n# 其他\n内容\n',
	);
	const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'primary-ok');
	assert.equal(
		shouldPreserveSectionZoomOnExternalWrite(
			content,
			sectionByTitle(content, '任务').startLine,
			plan,
		),
		true,
	);
	assert.equal(
		shouldPreserveSectionZoomOnExternalWrite(
			content,
			sectionByTitle(content, '其他').startLine,
			plan,
		),
		false,
	);
});

test('外部写盘保留判定（primary-ok 空主任务区）：聚焦主任务区保持', () => {
	const content = withPrimaryMark('任务', '# 任务\n\n# 其他\n内容\n');
	const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'primary-ok');
	assert.equal(
		shouldPreserveSectionZoomOnExternalWrite(
			content,
			sectionByTitle(content, '任务').startLine,
			plan,
		),
		true,
	);
});

test('外部写盘保留判定（tasks-section）：聚焦任务节保持，其它节退出', () => {
	const content = '# 任务\n正文\n# 复盘\n无任务\n';
	const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'tasks-section');
	assert.equal(
		shouldPreserveSectionZoomOnExternalWrite(
			content,
			sectionByTitle(content, '任务').startLine,
			plan,
		),
		true,
	);
	assert.equal(
		shouldPreserveSectionZoomOnExternalWrite(
			content,
			sectionByTitle(content, '复盘').startLine,
			plan,
		),
		false,
	);
});

test('外部写盘保留判定（new-section）：落点行号在末节内仍判假', () => {
	const content = '# 目标\n内容';
	const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'new-section');
	assert.equal(
		shouldPreserveSectionZoomOnExternalWrite(
			content,
			sectionByTitle(content, '目标').startLine,
			plan,
		),
		false,
	);
});

test('外部写盘保留判定（primary-missing 兜底 new-section）：kind 改写仍判假', () => {
	const content = withPrimaryMark('不存在', '# 目标\n内容');
	const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'primary-missing');
	assert.equal(
		shouldPreserveSectionZoomOnExternalWrite(
			content,
			sectionByTitle(content, '目标').startLine,
			plan,
		),
		false,
	);
});

test('外部写盘保留判定（primary-missing 兜底 last-task）：聚焦任务节保持', () => {
	const content = withPrimaryMark('不存在', '# 任务\n- [ ] 甲\n# 复盘\n');
	const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
	assert.equal(plan.kind, 'primary-missing');
	assert.equal(
		shouldPreserveSectionZoomOnExternalWrite(
			content,
			sectionByTitle(content, '任务').startLine,
			plan,
		),
		true,
	);
});

test('外部写盘保留判定与视图侧 resolveSectionZoomTarget 口径一致（不漂移）', () => {
	for (const content of [
		NO_MARK_CONTENT,
		withPrimaryMark('任务', '# 任务\n段落正文\n# 其他\n内容\n'),
		'# 任务\n正文\n# 复盘\n无任务\n',
		'# 任务\n- [ ] 甲\n# 复盘\n无任务\n',
	]) {
		const plan = computeTaskBlockInsertion(content, [NEW_TASK], OPTIONS);
		const sections = parseSections(content);
		for (const section of sections) {
			const expected =
				resolveSectionZoomTarget(sections, section.startLine) !== null &&
				isTaskInsertionInsideSection(section, plan);
			assert.equal(
				shouldPreserveSectionZoomOnExternalWrite(
					content,
					section.startLine,
					plan,
				),
				expected,
				`节「${section.title}」(${section.startLine}) 与视图侧口径不一致`,
			);
		}
	}
});
