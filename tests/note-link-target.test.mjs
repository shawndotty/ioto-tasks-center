import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

// 标题链接 / Block 链接纯函数层单测（[[Plan-20261218-102324]] §六）。
const jiti = createJiti(import.meta.url, { moduleCache: false });
const {
	sanitizeHeadingForLink,
	stripTrailingBlockId,
	buildHeadingWikilink,
	buildBlockWikilink,
	buildFileWikilink,
	generateBlockId,
	shouldInsertBlockIdOnNewLine,
	buildBlockIdSuffix,
	countMatchingHeadings,
} = await jiti.import('../src/tasks-center/note-link-target.ts');

test('sanitizeHeadingForLink：普通标题保持不变', () => {
	assert.equal(sanitizeHeadingForLink('Hello World'), 'Hello World');
});

test('sanitizeHeadingForLink：特殊字符替换为空格并压缩空白', () => {
	assert.equal(
		sanitizeHeadingForLink('A # B | C ^ D : [E] %'),
		'A B C D E',
	);
});

test('sanitizeHeadingForLink：首尾空白与连续空白压缩', () => {
	assert.equal(sanitizeHeadingForLink('   Trim   me  '), 'Trim me');
});

test('sanitizeHeadingForLink：清洗后为空', () => {
	assert.equal(sanitizeHeadingForLink('###'), '');
	assert.equal(sanitizeHeadingForLink('  !!!  '), '');
});

test('stripTrailingBlockId：剥离行尾 Block ID', () => {
	assert.deepEqual(stripTrailingBlockId('Foo ^abc-1'), {
		text: 'Foo',
		blockId: 'abc-1',
	});
});

test('stripTrailingBlockId：无 ID 保持文本', () => {
	assert.deepEqual(stripTrailingBlockId('Foo'), {
		text: 'Foo',
		blockId: null,
	});
});

test('stripTrailingBlockId：行尾空白不影响识别', () => {
	assert.deepEqual(stripTrailingBlockId('Foo ^abc-1   '), {
		text: 'Foo',
		blockId: 'abc-1',
	});
});

test('buildHeadingWikilink：不把行尾 ^id 带入标题', () => {
	assert.equal(
		buildHeadingWikilink('Note', 'Foo ^abc-1'),
		'[[Note#Foo]]',
	);
});

test('buildHeadingWikilink：普通与带路径 linktext', () => {
	assert.equal(
		buildHeadingWikilink('Note', 'My Heading'),
		'[[Note#My Heading]]',
	);
	assert.equal(
		buildHeadingWikilink('folder/Note', '中文标题'),
		'[[folder/Note#中文标题]]',
	);
});

test('buildBlockWikilink：生成 Block 引用链接', () => {
	assert.equal(
		buildBlockWikilink('folder/Note', 'abc123'),
		'[[folder/Note#^abc123]]',
	);
});

test('buildFileWikilink：普通、带路径与附件 linktext 均生成普通链接', () => {
	assert.equal(buildFileWikilink('Note'), '[[Note]]');
	assert.equal(buildFileWikilink('folder/Note'), '[[folder/Note]]');
	assert.equal(buildFileWikilink('附件/图片.png'), '[[附件/图片.png]]');
});

test('generateBlockId：6 位小写 base36', () => {
	const id = generateBlockId(new Set());
	assert.match(id, /^[a-z0-9]{6}$/);
});

test('generateBlockId：连续冲突时重试直到唯一', () => {
	const sequence = [
		0, 0, 0, 0, 0, 0, // 000000（冲突）
		0, 0, 0, 0, 0, 0.03, // 000001
	];
	let index = 0;
	const random = () => sequence[index++] ?? 0;
	const id = generateBlockId(new Set(['000000']), random);
	assert.equal(id, '000001');
	assert.equal(index, 12);
	assert.match(id, /^[a-z0-9]{6}$/);
});

test('shouldInsertBlockIdOnNewLine：引用 / 代码 / 表格 / 注释 / 脚注为 true', () => {
	for (const type of [
		'blockquote',
		'code',
		'table',
		'comment',
		'footnoteDefinition',
	]) {
		assert.equal(shouldInsertBlockIdOnNewLine(type), true, type);
	}
});

test('shouldInsertBlockIdOnNewLine：段落 / 列表 / 标题 / undefined 为 false', () => {
	for (const type of ['paragraph', 'list', 'heading', undefined]) {
		assert.equal(shouldInsertBlockIdOnNewLine(type), false, String(type));
	}
});

test('buildBlockIdSuffix：按块类型返回换行或空格分隔', () => {
	assert.equal(buildBlockIdSuffix('abc', 'blockquote'), '\n\n^abc');
	assert.equal(buildBlockIdSuffix('abc', 'code'), '\n\n^abc');
	assert.equal(buildBlockIdSuffix('abc', 'paragraph'), ' ^abc');
	assert.equal(buildBlockIdSuffix('abc', 'list'), ' ^abc');
	assert.equal(buildBlockIdSuffix('abc', undefined), ' ^abc');
});

test('countMatchingHeadings：唯一 / 重复 / 行尾带 ID / 清洗等价', () => {
	assert.equal(
		countMatchingHeadings([{ heading: '唯一' }], '唯一'),
		1,
	);
	assert.equal(
		countMatchingHeadings(
			[{ heading: '同名' }, { heading: '其他' }, { heading: '同名' }],
			'同名',
		),
		2,
	);
	assert.equal(
		countMatchingHeadings(
			[{ heading: 'Foo' }, { heading: 'Foo ^x' }],
			'Foo',
		),
		2,
	);
	assert.equal(
		countMatchingHeadings(
			[{ heading: 'A: B' }, { heading: 'A B' }],
			'A B',
		),
		2,
	);
});
