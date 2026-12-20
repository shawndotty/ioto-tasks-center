import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });
const {
	buildLocaleDictionary,
	getCurrentLang,
	resetLocaleCache,
	t,
	translate,
} = await jiti.import('../src/lang/helpter.ts');
const en = (await jiti.import('../src/lang/locale/en.ts')).default;
const zhCN = (await jiti.import('../src/lang/locale/zh-cn.ts')).default;
const zhTW = (await jiti.import('../src/lang/locale/zh-tw.ts')).default;

const keys = Object.keys(en);

test('packed locale arrays assemble into the same translations as en key order', () => {
	assert.equal(zhCN.length, keys.length);
	assert.equal(zhTW.length, keys.length);

	keys.forEach((key, index) => {
		assert.equal(translate('en', key), en[key], `en.${key}`);
		assert.equal(translate('zh-cn', key), zhCN[index], `zh-cn.${key}`);
		assert.equal(translate('zh-tw', key), zhTW[index], `zh-tw.${key}`);
	});
});

test('translate still interpolates placeholders for packed locales', () => {
	const key = 'priorityQuadrant.card.openAria';
	const index = keys.indexOf(key);
	assert.ok(index >= 0);
	assert.equal(
		translate('zh-cn', key, ['任务A']),
		zhCN[index].replace('{0}', '任务A'),
	);
	assert.equal(
		translate('zh-tw', key, ['任務A']),
		zhTW[index].replace('{0}', '任務A'),
	);
	assert.equal(translate('en', key, ['Task A']), 'Open task: Task A');
});

test('buildLocaleDictionary warns and leaves missing keys to English fallback', () => {
	const originalWarn = console.warn;
	const warnings = [];
	console.warn = (...args) => {
		warnings.push(args.join(' '));
	};
	try {
		const partial = buildLocaleDictionary(zhCN.slice(0, 3));
		assert.equal(warnings.length, 1);
		assert.match(warnings[0], /Locale value count mismatch/);
		assert.match(warnings[0], new RegExp(`expected ${keys.length}, got 3`));
		assert.deepEqual(Object.keys(partial), keys.slice(0, 3));

		const missingKey = keys[3];
		assert.equal(partial[missingKey], undefined);
		const merged = { ...en, ...partial };
		assert.equal(merged[missingKey], en[missingKey]);

		const empty = buildLocaleDictionary([]);
		assert.equal(warnings.length, 2);
		assert.deepEqual(empty, {});
	} finally {
		console.warn = originalWarn;
	}
});

test('buildLocaleDictionary ignores extra values beyond the en key count', () => {
	const originalWarn = console.warn;
	const warnings = [];
	console.warn = (...args) => {
		warnings.push(args.join(' '));
	};
	try {
		const extra = buildLocaleDictionary([...zhCN, 'extra value']);
		assert.equal(warnings.length, 1);
		assert.equal(Object.keys(extra).length, keys.length);
		assert.equal(extra[keys[0]], zhCN[0]);
	} finally {
		console.warn = originalWarn;
	}
});

test('language switching refreshes the cached dictionary and resetLocaleCache clears it', () => {
	const originalWindow = globalThis.window;
	const originalActiveDocument = globalThis.activeDocument;
	let language = 'zh-cn';

	globalThis.window = {
		localStorage: {
			getItem: (key) => (key === 'language' ? language : null),
		},
	};
	globalThis.activeDocument = {
		documentElement: {
			lang: 'en',
		},
	};

	try {
		resetLocaleCache();
		assert.equal(getCurrentLang(), 'zh-cn');
		assert.equal(t('view.title'), '任务中心');

		language = 'zh-tw';
		assert.equal(getCurrentLang(), 'zh-tw');
		assert.equal(t('view.title'), '任務中心');

		language = 'en';
		assert.equal(getCurrentLang(), 'en');
		assert.equal(t('view.title'), 'Tasks center');

		language = 'zh-cn';
		assert.equal(t('view.title'), '任务中心');
		resetLocaleCache();
		assert.equal(t('view.title'), '任务中心');
	} finally {
		resetLocaleCache();
		globalThis.window = originalWindow;
		globalThis.activeDocument = originalActiveDocument;
	}
});
