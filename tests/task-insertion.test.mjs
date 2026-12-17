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
const { computeTaskBlockInsertion, applyTaskInsertion } = await jiti.import(
	'../src/tasks-center/task-insertion.ts',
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
