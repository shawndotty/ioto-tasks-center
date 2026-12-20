import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });
const { firstAlias, resolveNoteNameLines } = await jiti.import(
	'../src/tasks-center/note-display-name.ts',
);

test('firstAlias：数组按 YAML 顺序取首个非空字符串', () => {
	assert.equal(firstAlias({ aliases: ['第一个', '第二个'] }), '第一个');
	assert.equal(firstAlias({ aliases: ['   ', '', '  有效别名  '] }), '有效别名');
	assert.equal(firstAlias({ aliases: [null, 42, { a: 1 }, '有效'] }), '有效');
	assert.equal(firstAlias({ aliases: ['   ', '', 42] }), undefined);
	assert.equal(firstAlias({ aliases: [] }), undefined);
});

test('firstAlias：单字符串与异常值回落', () => {
	assert.equal(firstAlias({ aliases: '  单个别名  ' }), '单个别名');
	assert.equal(firstAlias({ aliases: '   ' }), undefined);
	assert.equal(firstAlias({ aliases: null }), undefined);
	assert.equal(firstAlias({ aliases: { a: 'x' } }), undefined);
	assert.equal(firstAlias({ aliases: 42 }), undefined);
	assert.equal(firstAlias({}), undefined);
	assert.equal(firstAlias(undefined), undefined);
});

test('resolveNoteNameLines：无别名 / 空白 / 等于原名时仅主行', () => {
	assert.deepEqual(resolveNoteNameLines('原名', undefined), { primary: '原名' });
	assert.deepEqual(resolveNoteNameLines('原名', ''), { primary: '原名' });
	assert.deepEqual(resolveNoteNameLines('原名', '   '), { primary: '原名' });
	assert.deepEqual(resolveNoteNameLines('原名', '原名'), { primary: '原名' });
	assert.deepEqual(resolveNoteNameLines('原名', '  原名  '), { primary: '原名' });
});

test('resolveNoteNameLines：别名不同时主行为别名、次行为原名', () => {
	assert.deepEqual(resolveNoteNameLines('原名', '别名'), {
		primary: '别名',
		secondary: '原名',
	});
	assert.deepEqual(resolveNoteNameLines('原名', '  别名  '), {
		primary: '别名',
		secondary: '原名',
	});
});
