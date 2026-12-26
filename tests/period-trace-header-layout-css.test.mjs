import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const rawCss = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');
const headerSource = readFileSync(
	new URL('../src/views/period-trace/header.ts', import.meta.url),
	'utf8',
);

function findRule(source, selectorPattern) {
	const re = new RegExp(`${selectorPattern}\\s*\\{([^{}]*)\\}`, 'm');
	const match = source.match(re);
	return match ? match[1] : null;
}

// 从容器查询开头按花括号配对切出整块，避免跨块命中外层基础规则。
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

test('头部第一行 __top 为 Grid 三列布局，第二行 __controls 仍为 flex', () => {
	const top = findRule(css, '\\.ioto-pt-header__top');
	assert.ok(top, '缺少 .ioto-pt-header__top 规则');
	assert.match(top, /display\s*:\s*grid\s*;/);
	assert.doesNotMatch(top, /display\s*:\s*flex\s*;/);
	assert.match(top, /grid-template-areas\s*:\s*"title summary actions"\s*;/);

	const controls = findRule(css, '\\.ioto-pt-header__controls');
	assert.ok(controls, '缺少 .ioto-pt-header__controls 规则');
	assert.match(controls, /display\s*:\s*flex\s*;/);
	assert.match(controls, /flex-wrap\s*:\s*wrap\s*;/);
});

test('头部子元素带正确 grid-area 与收缩约束', () => {
	const title = findRule(css, '\\.ioto-pt-header__title');
	assert.ok(title, '缺少 .ioto-pt-header__title 规则');
	assert.match(title, /grid-area\s*:\s*title\s*;/);
	assert.match(title, /white-space\s*:\s*nowrap\s*;/);

	const summary = findRule(css, '\\.ioto-pt-summary');
	assert.ok(summary, '缺少 .ioto-pt-summary 规则');
	assert.match(summary, /grid-area\s*:\s*summary\s*;/);
	assert.match(summary, /min-width\s*:\s*0\s*;/);

	const actions = findRule(css, '\\.ioto-pt-header__actions');
	assert.ok(actions, '缺少 .ioto-pt-header__actions 规则');
	assert.match(actions, /grid-area\s*:\s*actions\s*;/);
	assert.match(actions, /margin-inline-start\s*:\s*0\s*;/);
});

test('620px 容器查询内头部两行重排且移除 flex-basis 死声明', () => {
	const block = findContainerBlock(css, '@container ioto-pt \\(max-width:\\s*620px\\)');
	assert.ok(block, '缺少 @container ioto-pt (max-width: 620px) 块');

	const narrowTop = findRule(block, '\\.ioto-pt-header__top');
	assert.ok(narrowTop, '容器查询内缺少 .ioto-pt-header__top 重排规则');
	assert.match(narrowTop, /grid-template-columns\s*:\s*minmax\(0,\s*1fr\)\s*auto\s*;/);
	assert.match(narrowTop, /grid-template-areas\s*:\s*"title actions"\s*"summary summary"\s*;/);

	const narrowTitle = findRule(block, '\\.ioto-pt-header__title');
	assert.ok(narrowTitle, '容器查询内缺少 .ioto-pt-header__title 省略规则');
	assert.match(narrowTitle, /overflow\s*:\s*hidden\s*;/);
	assert.match(narrowTitle, /text-overflow\s*:\s*ellipsis\s*;/);

	assert.doesNotMatch(block, /flex-basis\s*:\s*100%\s*;/);
	assert.doesNotMatch(css, /\.ioto-pt-summary\s*\{[^{}]*flex-basis\s*:\s*100%\s*;/);
});

test('时间段字段 badge 已移除，字段按钮不再共用预设 chip 规则', () => {
	assert.doesNotMatch(css, /\.ioto-pt-field-badge/);
	assert.doesNotMatch(headerSource, /ioto-pt-field-badge/);
	assert.doesNotMatch(headerSource, /fieldBadgeEl/);

	const select = findRule(css, '\\.ioto-pt-preset__select');
	assert.ok(select, '缺少 .ioto-pt-preset__select chip 规则');
	assert.doesNotMatch(select, /ioto-pt-field__btn/);
	assert.ok(
		!css.includes('.ioto-pt-preset__select,\n.ioto-pt-field__btn') &&
			findRule(css, '\\.ioto-pt-preset__select\\s*,\\s*\\.ioto-pt-field__btn') === null,
		'.ioto-pt-field__btn 不应再与预设 select 共用规则',
	);
});

test('时间段字段按钮弱化样式契约（透明底 + 激活下划线）', () => {
	const btnPattern = 'button:not\\(\\.clickable-icon\\)\\.ioto-pt-field__btn';
	const base = findRule(css, btnPattern);
	assert.ok(base, '缺少字段按钮基础规则');
	assert.match(base, /background\s*:\s*transparent/);
	assert.match(base, /border\s*:\s*none/);
	assert.match(base, /border-radius\s*:\s*0/);
	assert.match(base, /box-shadow\s*:\s*inset 0 -2px 0 transparent/);
	assert.match(base, /color\s*:\s*var\(--text-muted\)/);
	assert.match(base, /font-weight\s*:\s*500/);
	assert.match(base, /height\s*:\s*var\(--ioto-pt-control-h\)/);

	const hover = findRule(css, `${btnPattern}:hover`);
	assert.ok(hover, '缺少字段按钮 :hover 规则');
	assert.match(hover, /background\s*:\s*transparent/);

	const active = findRule(css, `${btnPattern}\\.is-active`);
	assert.ok(active, '缺少字段按钮 .is-active 规则');
	assert.match(
		active,
		/box-shadow\s*:\s*inset 0 -2px 0 var\(--interactive-accent\)/,
	);
	assert.match(active, /color\s*:\s*var\(--text-normal\)/);

	const focus = findRule(css, `${btnPattern}:focus-visible`);
	assert.ok(focus, '缺少字段按钮 :focus-visible 规则');
	assert.match(focus, /outline\s*:/);

	const tablet = findRule(
		css,
		'\\.is-tablet button:not\\(\\.clickable-icon\\)\\.ioto-pt-field__btn',
	);
	assert.ok(tablet, '缺少平板字段按钮覆盖规则');
	assert.match(tablet, /padding\s*:\s*0 2px/);

	const fieldGroup = findRule(css, '\\.ioto-pt-field');
	assert.ok(fieldGroup, '缺少 .ioto-pt-field 规则');
	assert.match(fieldGroup, /gap\s*:\s*10px/);

	// 规则顺序：基础 → :hover → .is-active（激活项悬停仍保持 accent 下划线）。
	const baseIdx = css.search(
		/button:not\(\.clickable-icon\)\.ioto-pt-field__btn\s*\{/,
	);
	const hoverIdx = css.search(
		/button:not\(\.clickable-icon\)\.ioto-pt-field__btn:hover\s*\{/,
	);
	const activeIdx = css.search(
		/button:not\(\.clickable-icon\)\.ioto-pt-field__btn\.is-active\s*\{/,
	);
	assert.ok(baseIdx >= 0 && hoverIdx > baseIdx && activeIdx > hoverIdx);
});

test('时间段字段组带无障碍分组标签且保留切换语义', () => {
	assert.match(headerSource, /role:\s*'group'/);
	assert.match(headerSource, /aria-label':\s*t\(['"]priorityQuadrant\.time\.label['"]\)/);
	assert.match(headerSource, /toggleClass\('is-active'/);
	assert.match(headerSource, /setAttribute\('aria-pressed'/);
});
