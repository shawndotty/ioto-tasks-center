import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const rawCss = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');
const cardRendererSource = readFileSync(
	new URL('../src/views/period-trace/card-renderer.ts', import.meta.url),
	'utf8',
);

function findRule(source, selectorPattern) {
	const re = new RegExp(`${selectorPattern}\\s*\\{([^{}]*)\\}`, 'm');
	const match = source.match(re);
	return match ? match[1] : null;
}

function findContainerBlock(source, headerPattern) {
	const match = new RegExp(`${headerPattern}\\s*\\{`, 'm').exec(source);
	if (!match) return null;
	let depth = 0;
	for (let i = match.index + match[0].length - 1; i < source.length; i++) {
		const ch = source[i];
		if (ch === '{') depth++;
		else if (ch === '}') {
			depth--;
			if (depth === 0) return source.slice(match.index + match[0].length, i);
		}
	}
	return null;
}

test('旧 L3 药片选择器已移除，chip token 定义仍在', () => {
	assert.equal(/\.ioto-pt-section\b/.test(css), false);
	assert.equal(/\.ioto-pt-chips\b/.test(css), false);
	assert.equal(/\.ioto-pt-chip(?!-border|-bg|-radius|-pad)\b/.test(css), false);
	assert.match(css, /--ioto-pt-chip-border\s*:/);
	assert.match(css, /--ioto-pt-chip-bg\s*:/);
	assert.match(css, /--ioto-pt-chip-radius\s*:/);
	assert.match(css, /--ioto-pt-chip-pad\s*:/);
});

test('Tab 规则：单行不折行、激活态 accent、禁态存在', () => {
	const tab = findRule(css, '\\.ioto-pt-tab');
	assert.ok(tab, '缺少 .ioto-pt-tab 规则');
	assert.match(tab, /white-space\s*:\s*nowrap\s*;/);

	const active = findRule(css, '\\.ioto-pt-tab\\.is-active');
	assert.ok(active, '缺少 .ioto-pt-tab.is-active 规则');
	assert.match(active, /border-color\s*:\s*var\(--interactive-accent\)\s*;/);
	assert.match(active, /color\s*:\s*var\(--text-accent\)\s*;/);

	const disabled = findRule(css, '\\.ioto-pt-tab:disabled');
	assert.ok(disabled, '缺少 .ioto-pt-tab:disabled 规则');
	assert.match(disabled, /cursor\s*:\s*default\s*;/);
});

test('列表行：grid 单列布局，三个文本列可省略', () => {
	const row = findRule(css, '\\.ioto-pt-link-row');
	assert.ok(row, '缺少 .ioto-pt-link-row 规则');
	assert.match(row, /display\s*:\s*grid\s*;/);

	const textCols = findRule(
		css,
		'\\.ioto-pt-link-row__title,\\s*\\.ioto-pt-link-row__alias,\\s*\\.ioto-pt-link-row__folder',
	);
	assert.ok(textCols, '缺少文本列共用规则');
	assert.match(textCols, /min-width\s*:\s*0\s*;/);
	assert.match(textCols, /text-overflow\s*:\s*ellipsis\s*;/);
	assert.match(textCols, /white-space\s*:\s*nowrap\s*;/);
});

test('720 容器查询隐藏目录列，时段外开关规则存在', () => {
	const block = findContainerBlock(css, '@container ioto-pt \\(max-width:\\s*720px\\)');
	assert.ok(block, '缺少 @container ioto-pt (max-width: 720px) 块');

	const narrowRow = findRule(block, '\\.ioto-pt-link-row');
	assert.ok(narrowRow, '720 块缺少 .ioto-pt-link-row 规则');
	assert.match(
		narrowRow,
		/grid-template-columns\s*:\s*minmax\(0,\s*1\.6fr\)\s*minmax\(0,\s*1fr\)\s*auto\s*;/,
	);

	const narrowFolder = findRule(block, '\\.ioto-pt-link-row__folder');
	assert.ok(narrowFolder, '720 块缺少 .ioto-pt-link-row__folder 规则');
	assert.match(narrowFolder, /display\s*:\s*none\s*;/);

	const toggle = findRule(css, '\\.ioto-pt-oob__toggle');
	assert.ok(toggle, '缺少 .ioto-pt-oob__toggle 规则');
});

test('时段外开关：提权 + chip 胶囊内边距 + 交互态', () => {
	assert.match(
		css,
		/button:not\(\.clickable-icon\)\.ioto-pt-oob__toggle\s*\{/,
		'时段外开关需提权到 button:not(.clickable-icon) 之上，避免核心按钮基线覆盖',
	);
	const toggle = findRule(css, 'button:not\\(\\.clickable-icon\\)\\.ioto-pt-oob__toggle');
	assert.ok(toggle, '缺少提权后的 .ioto-pt-oob__toggle 规则');
	assert.match(toggle, /padding\s*:\s*var\(--ioto-pt-chip-pad\)\s*;/);
	assert.doesNotMatch(toggle, /padding\s*:\s*0\s*;/);
	assert.match(toggle, /border\s*:\s*var\(--ioto-pt-chip-border\)\s*;/);
	assert.match(toggle, /border-radius\s*:\s*var\(--ioto-pt-chip-radius\)\s*;/);
	assert.match(toggle, /background\s*:\s*var\(--ioto-pt-chip-bg\)\s*;/);
	assert.match(toggle, /box-shadow\s*:\s*none\s*;/);

	const hover = findRule(
		css,
		'button:not\\(\\.clickable-icon\\)\\.ioto-pt-oob__toggle:hover',
	);
	assert.ok(hover, '缺少 :hover 规则');
	assert.match(hover, /background\s*:\s*var\(--background-modifier-hover\)\s*;/);
	assert.match(hover, /color\s*:\s*var\(--text-accent\)\s*;/);

	const expanded = findRule(
		css,
		'button:not\\(\\.clickable-icon\\)\\.ioto-pt-oob__toggle\\[aria-expanded="true"\\]',
	);
	assert.ok(expanded, '缺少展开态规则');
	assert.match(expanded, /color\s*:\s*var\(--text-accent\)\s*;/);

	const focus = findRule(
		css,
		'button:not\\(\\.clickable-icon\\)\\.ioto-pt-oob__toggle:focus-visible',
	);
	assert.ok(focus, '缺少 :focus-visible 规则');
	assert.match(focus, /outline\s*:\s*2px\s+solid\s+var\(--interactive-accent\)\s*;/);

	assert.match(toggle, /gap\s*:\s*4px\s*;/);
	const icon = findRule(css, '\\.ioto-pt-oob__toggle-icon');
	assert.ok(icon, '缺少 .ioto-pt-oob__toggle-icon 规则');
	assert.match(icon, /display\s*:\s*inline-flex\s*;/);
	const iconSvg = findRule(css, '\\.ioto-pt-oob__toggle-icon svg');
	assert.ok(iconSvg, '缺少图标 svg 尺寸规则');
	assert.match(iconSvg, /width\s*:\s*14px\s*;/);
	assert.match(iconSvg, /height\s*:\s*14px\s*;/);
	assert.match(cardRendererSource, /cls:\s*'ioto-pt-oob__toggle-label'/);
	assert.match(cardRendererSource, /cls:\s*'ioto-pt-oob__toggle-icon'/);
	assert.match(
		cardRendererSource,
		/setIcon\(iconEl,\s*expanded\s*\?\s*'chevron-up'\s*:\s*'chevron-down'\)/,
	);
	assert.match(cardRendererSource, /'aria-hidden':\s*'true'/);
});

test('L3 次要操作规范：可切换用胶囊、一次性动作用文字按钮', () => {
	assert.match(rawCss, /Period Trace 次要操作规范/);

	const toggle = findRule(
		css,
		'button:not\\(\\.clickable-icon\\)\\.ioto-pt-oob__toggle',
	);
	assert.ok(toggle, '缺少提权后的时段外开关规则');
	assert.match(toggle, /border\s*:\s*var\(--ioto-pt-chip-border\)\s*;/);
	assert.match(toggle, /background\s*:\s*var\(--ioto-pt-chip-bg\)\s*;/);
	assert.match(toggle, /border-radius\s*:\s*var\(--ioto-pt-chip-radius\)\s*;/);

	const clear = findRule(
		css,
		'button:not\\(\\.clickable-icon\\)\\.ioto-pt-search-clear',
	);
	assert.ok(clear, '缺少提权后的清除搜索规则');
	assert.match(clear, /border\s*:\s*0\s*;/);
	assert.match(clear, /background\s*:\s*transparent\s*;/);
	assert.match(clear, /border-radius\s*:\s*var\(--ioto-pt-chip-radius\)\s*;/);
	const clearHover = findRule(css, '\\.ioto-pt-search-clear:hover');
	assert.ok(clearHover, '缺少清除搜索 :hover 规则');
	assert.match(clearHover, /background\s*:\s*var\(--background-modifier-hover\)\s*;/);
});
