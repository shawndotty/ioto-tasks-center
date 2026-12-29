/**
 * 自定义主题文件夹路径纯函数单测（[[Plan-20261229-212336]] S5）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, {
	moduleCache: true,
	alias: { obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname },
});

const { parseCustomThemesFolder, normalizeCustomThemesFolder } =
	await jiti.import('../src/custom-themes/folder-path.ts');
const { DEFAULT_CUSTOM_THEMES_FOLDER } = await jiti.import(
	'../src/custom-themes/schema.ts',
);

test('空白 / 非字符串 → 默认路径', () => {
	for (const value of [undefined, null, 123, '', '   ', '\t\n']) {
		assert.deepEqual(parseCustomThemesFolder(value), {
			ok: true,
			path: DEFAULT_CUSTOM_THEMES_FOLDER,
		});
		assert.equal(normalizeCustomThemesFolder(value), DEFAULT_CUSTOM_THEMES_FOLDER);
	}
});

test('合法路径规范化：trim、反斜杠、./、重复斜杠、中文与空格', () => {
	assert.deepEqual(parseCustomThemesFolder(' 2-输出/我的主题/ '), {
		ok: true,
		path: '2-输出/我的主题',
	});
	assert.deepEqual(parseCustomThemesFolder('2-输出\\我的主题'), {
		ok: true,
		path: '2-输出/我的主题',
	});
	assert.deepEqual(parseCustomThemesFolder('./2-输出/我的主题'), {
		ok: true,
		path: '2-输出/我的主题',
	});
	assert.deepEqual(parseCustomThemesFolder('2-输出//我的 主题/'), {
		ok: true,
		path: '2-输出/我的 主题',
	});
	assert.deepEqual(parseCustomThemesFolder('1-输入/我的 主题'), {
		ok: true,
		path: '1-输入/我的 主题',
	});
	assert.deepEqual(parseCustomThemesFolder('.hidden/themes'), {
		ok: true,
		path: '.hidden/themes',
	});
});

test('非法路径：绝对路径 / 盘符 / 相对上级 / 根目录 / .obsidian', () => {
	const cases = [
		['/abs', 'absolute'],
		['\\abs', 'absolute'],
		['C:\\themes', 'absolute'],
		['c:themes', 'absolute'],
		['../x', 'parent'],
		['a/../b', 'parent'],
		['a\\..\\b', 'parent'],
		['.', 'root'],
		['./', 'root'],
		['./.', 'root'],
		['.obsidian', 'obsidianDir'],
		['.obsidian/plugins/x', 'obsidianDir'],
	];
	for (const [value, error] of cases) {
		assert.deepEqual(parseCustomThemesFolder(value), { ok: false, error }, value);
		assert.equal(
			normalizeCustomThemesFolder(value),
			DEFAULT_CUSTOM_THEMES_FOLDER,
			value,
		);
	}
});
