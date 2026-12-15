import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });
const {
	getTaskTemplateSettingsVisibility,
	getTaskTemplatePathCandidates,
} = await jiti.import('../src/tasks-center/task-template-config.ts');

test('file 模式且有路径：只显示模板文件路径并渲染为链接', () => {
	assert.deepEqual(
		getTaskTemplateSettingsVisibility({
			sourceMode: 'file',
			templatePath: '模板/任务.md',
			inlineContent: '历史内容',
		}),
		{
			showFilePath: true,
			showInlineContent: false,
			showPathLink: true,
		},
	);
});

test('file 模式路径为空或仅空白：不显示链接', () => {
	for (const templatePath of ['', '   ']) {
		assert.deepEqual(
			getTaskTemplateSettingsVisibility({
				sourceMode: 'file',
				templatePath,
				inlineContent: '',
			}),
			{
				showFilePath: true,
				showInlineContent: false,
				showPathLink: false,
			},
		);
	}
});

test('inline 模式即使残留 templatePath：只显示模板内容且不显示链接', () => {
	assert.deepEqual(
		getTaskTemplateSettingsVisibility({
			sourceMode: 'inline',
			templatePath: '模板/旧任务.md',
			inlineContent: '# 模板',
		}),
		{
			showFilePath: false,
			showInlineContent: true,
			showPathLink: false,
		},
	);
});

test('非法或缺失字段输入按默认 file 模式处理且不抛错', () => {
	for (const input of [null, undefined, {}, { sourceMode: 'unknown' }]) {
		assert.deepEqual(getTaskTemplateSettingsVisibility(input), {
			showFilePath: true,
			showInlineContent: false,
			showPathLink: false,
		});
	}
});

test('getTaskTemplatePathCandidates：空白返回空数组', () => {
	assert.deepEqual(getTaskTemplatePathCandidates(''), []);
	assert.deepEqual(getTaskTemplatePathCandidates('   '), []);
});

test('getTaskTemplatePathCandidates：正常 .md 路径原样返回单候选', () => {
	assert.deepEqual(getTaskTemplatePathCandidates('模板/任务.md'), [
		'模板/任务.md',
	]);
});

test('getTaskTemplatePathCandidates：无后缀追加 .md 候选，大写 .MD 不追加', () => {
	assert.deepEqual(getTaskTemplatePathCandidates('模板/任务'), [
		'模板/任务',
		'模板/任务.md',
	]);
	assert.deepEqual(getTaskTemplatePathCandidates('模板/TASK.MD'), [
		'模板/TASK.MD',
	]);
});

test('getTaskTemplatePathCandidates：规范化反斜杠、前导 ./ / 与多余斜杠', () => {
	assert.deepEqual(getTaskTemplatePathCandidates('.\\模板\\任务'), [
		'模板/任务',
		'模板/任务.md',
	]);
	assert.deepEqual(getTaskTemplatePathCandidates('//模板//子目录///任务'), [
		'模板/子目录/任务',
		'模板/子目录/任务.md',
	]);
	assert.deepEqual(getTaskTemplatePathCandidates('././模板//任务'), [
		'模板/任务',
		'模板/任务.md',
	]);
	assert.deepEqual(getTaskTemplatePathCandidates('/模板/任务.md'), [
		'模板/任务.md',
	]);
});

test('getTaskTemplatePathCandidates：结果去重并保持顺序', () => {
	const candidates = getTaskTemplatePathCandidates('模板/任务');
	assert.deepEqual(candidates, Array.from(new Set(candidates)));
	assert.equal(candidates[0], '模板/任务');
	assert.equal(candidates[1], '模板/任务.md');
});
