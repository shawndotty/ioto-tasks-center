import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const rawCss = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');

function findRule(source, selectorPattern) {
	const re = new RegExp(`${selectorPattern}\\s*\\{([^{}]*)\\}`, 'm');
	const match = source.match(re);
	return match ? match[1] : null;
}

test('面包屑 __link 与 __home/__back 共用 chip 规则与 hover', () => {
	const shared = findRule(
		css,
		'button:not\\(\\.clickable-icon\\)\\.ioto-pt-breadcrumb__home,\\s*button:not\\(\\.clickable-icon\\)\\.ioto-pt-breadcrumb__link,\\s*button:not\\(\\.clickable-icon\\)\\.ioto-pt-breadcrumb__back',
	);
	assert.ok(shared, '缺少面包屑三按钮公共规则');
	assert.match(shared, /border\s*:\s*var\(--ioto-pt-chip-border\)\s*;/);
	assert.match(shared, /border-radius\s*:\s*var\(--ioto-pt-chip-radius\)\s*;/);
	assert.match(shared, /background\s*:\s*var\(--ioto-pt-chip-bg\)\s*;/);

	const hover = findRule(
		css,
		'button:not\\(\\.clickable-icon\\)\\.ioto-pt-breadcrumb__home:hover,\\s*button:not\\(\\.clickable-icon\\)\\.ioto-pt-breadcrumb__link:hover,\\s*button:not\\(\\.clickable-icon\\)\\.ioto-pt-breadcrumb__back:hover',
	);
	assert.ok(hover, '缺少面包屑三按钮 hover 公共规则');
	assert.match(hover, /border-color\s*:\s*var\(--interactive-accent\)\s*;/);
	assert.match(hover, /color\s*:\s*var\(--text-accent\)\s*;/);
});

test('面包屑按钮与当前项带溢出省略约束', () => {
	const link = findRule(css, '\\.ioto-pt-breadcrumb__link');
	assert.ok(link, '缺少 .ioto-pt-breadcrumb__link 规则');
	assert.match(link, /min-width\s*:\s*0\s*;/);
	assert.match(link, /max-width\s*:\s*min\(260px,\s*40vw\)\s*;/);
	assert.match(link, /overflow\s*:\s*hidden\s*;/);
	assert.match(link, /text-overflow\s*:\s*ellipsis\s*;/);
	assert.match(link, /white-space\s*:\s*nowrap\s*;/);

	const item = findRule(css, '\\.ioto-pt-breadcrumb__item');
	assert.ok(item, '缺少 .ioto-pt-breadcrumb__item 规则');
	assert.match(item, /max-width\s*:\s*min\(260px,\s*40vw\)\s*;/);
});
