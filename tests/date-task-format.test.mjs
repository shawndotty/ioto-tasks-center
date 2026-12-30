import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';
import moment from 'moment';

const jiti = createJiti(import.meta.url, {
	moduleCache: false,
	alias: {
		obsidian: new URL('./stubs/obsidian.mjs', import.meta.url).pathname,
	},
});
const {
	DEFAULT_DATE_TASK_DATE_FORMAT,
	formatDateByPattern,
	normalizeDateTaskDateFormat,
	normalizeTDLDateFormat,
} = await jiti.import('../src/tasks-center/date-task-format.ts');

const FIXED_LOCAL_DATE = new Date(2026, 4, 30, 12, 0, 0);

test('空白日期格式会回退到默认值', () => {
	assert.equal(
		normalizeDateTaskDateFormat('   '),
		DEFAULT_DATE_TASK_DATE_FORMAT,
	);
});

test('非空日期格式会按原样保留', () => {
	assert.equal(
		normalizeDateTaskDateFormat('[截止] YYYY-MM-DD HH:mm'),
		'[截止] YYYY-MM-DD HH:mm',
	);
});

test('支持 [] 语法与中文字符混排', () => {
	moment.locale('zh-cn');

	assert.equal(
		formatDateByPattern(FIXED_LOCAL_DATE, 'YYYY[年]M[月]D[日]'),
		'2026年5月30日',
	);
	assert.equal(
		formatDateByPattern(FIXED_LOCAL_DATE, '[截止] YYYY-MM-DD'),
		'截止 2026-05-30',
	);
});

test('本地化 token 会跟随当前语言', () => {
	moment.locale('en');
	assert.equal(
		formatDateByPattern(FIXED_LOCAL_DATE, 'MMMM dddd'),
		'May Saturday',
	);

	moment.locale('zh-cn');
	assert.equal(
		formatDateByPattern(FIXED_LOCAL_DATE, 'MMMM dddd'),
		'五月 星期六',
	);
});

// [[Coding Plan-20261230-225353]]：跨年周任务归属 —— 周格式里的 YYYY/YY 按 ISO 周历年份计算。
test('normalizeTDLDateFormat 表驱动：周 token 替换 / 幂等 / 非周格式原样 / 转义段不动', () => {
	const cases = [
		['YYYY-[Week]-WW', 'GGGG-[Week]-WW'],
		['YYYY-[W]-WW', 'GGGG-[W]-WW'],
		['GGGG-[Week]-WW', 'GGGG-[Week]-WW'],
		['YYYY-MM-DD', 'YYYY-MM-DD'],
		['YYYY-MM', 'YYYY-MM'],
		['YYYY年M月D日', 'YYYY年M月D日'],
		['YYYY-[Week]-WW-[YYYY]', 'GGGG-[Week]-WW-[YYYY]'],
		['YYYY-[第]WW[周]', 'GGGG-[第]WW[周]'],
		['YY-WW', 'GG-WW'],
		['YYYY-ww', 'gggg-ww'],
		['', ''],
		[null, null],
	];
	for (const [input, expected] of cases) {
		assert.equal(normalizeTDLDateFormat(input), expected);
	}
});

test('周格式旧写法 YYYY-[Week]-WW 与 GGGG-[Week]-WW 在跨年边界输出一致', () => {
	moment.locale('zh-cn');
	const ISO_FORMAT = 'GGGG-[Week]-WW';
	const LEGACY_FORMAT = 'YYYY-[Week]-WW';
	const cases = [
		[new Date(2025, 11, 29, 12, 0, 0), '2026-Week-01'], // 周一
		[new Date(2026, 11, 31, 12, 0, 0), '2026-Week-53'], // 周四
		[new Date(2027, 0, 1, 12, 0, 0), '2026-Week-53'], // 周五
		[new Date(2027, 0, 4, 12, 0, 0), '2027-Week-01'], // 周一
	];
	for (const [date, expected] of cases) {
		assert.equal(formatDateByPattern(date, ISO_FORMAT), expected);
		assert.equal(formatDateByPattern(date, LEGACY_FORMAT), expected);
	}
});

test('跨年边界下旧写法不加规范化会拼出错年组合（回归对照）', () => {
	// 对照值：直接交给 moment 时 YYYY 按日历年输出，这就是本次要修的问题
	moment.locale('zh-cn');
	assert.equal(
		moment(new Date(2025, 11, 29, 12, 0, 0)).format('YYYY-[Week]-WW'),
		'2025-Week-01',
	);
});
