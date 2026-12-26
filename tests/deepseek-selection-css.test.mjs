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

// 按花括号配对向上/向下切出包含指定片段的最内层完整块，避免跨块误匹配。
function findBlockContaining(source, needle) {
	const idx = source.indexOf(needle);
	if (idx < 0) return null;
	let depth = 0;
	let open = -1;
	for (let i = idx; i >= 0; i--) {
		if (source[i] === '}') depth++;
		else if (source[i] === '{') {
			if (depth === 0) {
				open = i;
				break;
			}
			depth--;
		}
	}
	if (open < 0) return null;
	let d = 0;
	for (let i = open; i < source.length; i++) {
		if (source[i] === '{') d++;
		else if (source[i] === '}') {
			d--;
			if (d === 0) return source.slice(open + 1, i);
		}
	}
	return null;
}

function findBlocksByHeader(source, headerPattern) {
	const re = new RegExp(`${headerPattern}\\s*\\{`, 'gm');
	const blocks = [];
	for (const match of source.matchAll(re)) {
		let depth = 0;
		const start = match.index + match[0].length - 1;
		for (let i = start; i < source.length; i++) {
			if (source[i] === '{') depth++;
			else if (source[i] === '}') {
				depth--;
				if (depth === 0) {
					blocks.push(source.slice(start + 1, i));
					break;
				}
			}
		}
	}
	return blocks;
}

function tokenValue(block, name) {
	const match = block.match(new RegExp(`${name}\\s*:\\s*([^;]+);`));
	return match ? match[1].trim() : null;
}

function brandMixPercent(value) {
	const match = value.match(/var\(--ioto-tv-d-brand\)\s*(\d+(?:\.\d+)?)%/);
	return match ? Number(match[1]) : null;
}

function alphaOf(value) {
	const match = value.match(/rgba\([^)]*,\s*([\d.]+)\)/);
	return match ? Number(match[1]) : null;
}

const lightBlock = findBlockContaining(css, '--ioto-tv-d-row: #FFFFFF;');
const darkBlock = findBlockContaining(css, '--ioto-tv-d-row: #121929;');
const selectedRule = findRule(
	css,
	'\\.ioto-task-view\\.is-deepseek \\.ioto-task-view__card\\.is-selected',
);
const editingRule = findRule(
	css,
	'\\.ioto-task-view\\.is-deepseek \\.ioto-task-view__card\\.is-editing',
);

test('A1 选中态含 inset 品牌蓝左条且不再引用药丸描边令牌', () => {
	assert.ok(selectedRule, '缺少 DeepSeek 卡片 .is-selected 规则');
	assert.match(selectedRule, /box-shadow\s*:[\s\S]*inset\s+3px\s+0\s+0\s+var\(--ioto-tv-d-card-selected-bar\)/);
	assert.match(selectedRule, /border-color\s*:\s*var\(--ioto-tv-d-card-selected-border\)/);
	assert.doesNotMatch(selectedRule, /--ioto-tv-d-pill-border/);
});

test('A2 浅色/深色选中底均提升混色比例且区别于悬停底', () => {
	assert.ok(lightBlock, '未找到浅色 DeepSeek 令牌块');
	assert.ok(darkBlock, '未找到深色 DeepSeek 令牌块');

	const lightBg = tokenValue(lightBlock, '--ioto-tv-d-card-selected-bg');
	const darkBg = tokenValue(darkBlock, '--ioto-tv-d-card-selected-bg');
	assert.ok(lightBg && darkBg, '缺少 --ioto-tv-d-card-selected-bg');

	const lightPercent = brandMixPercent(lightBg);
	const darkPercent = brandMixPercent(darkBg);
	assert.ok(lightPercent !== null && lightPercent >= 12, `浅色选中底比例不足 12%：${lightBg}`);
	assert.ok(darkPercent !== null && darkPercent >= 24, `深色选中底比例不足 24%：${darkBg}`);

	const lightHover = tokenValue(lightBlock, '--ioto-tv-d-row-hover');
	const darkHover = tokenValue(darkBlock, '--ioto-tv-d-row-hover');
	assert.ok(lightHover && darkHover, '缺少 --ioto-tv-d-row-hover');
	assert.notEqual(lightBg, lightHover);
	assert.notEqual(darkBg, darkHover);
});

test('A3 选中描边与悬停描边令牌分离，悬停描边为中性低透明度', () => {
	assert.ok(lightBlock && darkBlock);

	for (const [label, block] of [
		['浅色', lightBlock],
		['深色', darkBlock],
	]) {
		const selectedBorder = tokenValue(block, '--ioto-tv-d-card-selected-border');
		const hoverBorder = tokenValue(block, '--ioto-tv-d-card-hover-border');
		assert.ok(selectedBorder, `${label}缺少 --ioto-tv-d-card-selected-border`);
		assert.ok(hoverBorder, `${label}缺少 --ioto-tv-d-card-hover-border`);
		assert.match(selectedBorder, /var\(--ioto-tv-d-brand\)/, `${label}选中描边应为品牌蓝混色`);
		assert.doesNotMatch(hoverBorder, /var\(--ioto-tv-d-brand\)/, `${label}悬停描边应为中性色`);
		assert.doesNotMatch(hoverBorder, /color-mix/, `${label}悬停描边不应使用品牌蓝混色`);
		assert.match(hoverBorder, /^rgba\(/, `${label}悬停描边应为低透明度 rgba`);
	}
});

test('A4 已完成卡片规则已前移到选中态之前且仅保留一处', () => {
	const doneMatches = css.match(
		/\.ioto-task-view\.is-deepseek \.ioto-task-view__card\[data-task="x"\]\s*,/g,
	);
	assert.equal(doneMatches?.length, 1, '已完成卡片规则应只出现一次');

	const doneIdx = css.search(
		/\.ioto-task-view\.is-deepseek \.ioto-task-view__card\[data-task="x"\]\s*,/,
	);
	const selectedIdx = css.search(
		/\.ioto-task-view\.is-deepseek \.ioto-task-view__card\.is-selected\s*\{/,
	);
	assert.ok(doneIdx >= 0 && selectedIdx >= 0, '缺少已完成或选中态规则');
	assert.ok(doneIdx < selectedIdx, '已完成卡片规则应位于 .is-selected 之前');
});

test('A5 编辑态继承选中左条且编辑环透明度已加强', () => {
	assert.ok(editingRule, '缺少 DeepSeek 卡片 .is-editing 规则');
	assert.match(editingRule, /box-shadow\s*:[\s\S]*inset\s+3px\s+0\s+0\s+var\(--ioto-tv-d-card-selected-bar\)/);
	assert.match(editingRule, /var\(--ioto-tv-d-edit-ring\)/);
	assert.match(editingRule, /background\s*:\s*var\(--ioto-tv-d-card-selected-bg\)/);
	assert.match(editingRule, /border-color\s*:\s*var\(--ioto-tv-d-card-selected-border\)/);

	const lightRing = alphaOf(tokenValue(lightBlock, '--ioto-tv-d-edit-ring') ?? '');
	const darkRing = alphaOf(tokenValue(darkBlock, '--ioto-tv-d-edit-ring') ?? '');
	assert.ok(lightRing !== null && lightRing >= 0.22, `浅色编辑环透明度不足 0.22：${lightRing}`);
	assert.ok(darkRing !== null && darkRing >= 0.3, `深色编辑环透明度不足 0.30：${darkRing}`);
});

test('A6 键盘焦点环保留', () => {
	const focus = findRule(
		css,
		'\\.ioto-task-view\\.is-deepseek \\.ioto-task-view__card\\.is-selected:focus-visible',
	);
	assert.ok(focus, '缺少 .is-selected:focus-visible 规则');
	assert.match(focus, /outline\s*:\s*2px\s+solid\s+var\(--ioto-tv-d-brand\)/);
});

test('A7 深色覆盖段已定义全部四个选中态新令牌', () => {
	assert.ok(darkBlock, '未找到深色 DeepSeek 令牌块');
	for (const token of [
		'--ioto-tv-d-card-selected-bg',
		'--ioto-tv-d-card-selected-border',
		'--ioto-tv-d-card-selected-bar',
		'--ioto-tv-d-card-selected-ring',
	]) {
		assert.ok(tokenValue(darkBlock, token), `深色块缺少 ${token}`);
	}
});

test('A8 增强对比度模式强化选中描边与外环', () => {
	const contrastBlock = findBlocksByHeader(css, '@media \\(prefers-contrast: more\\)').find(
		(block) => block.includes('.is-deepseek'),
	);
	assert.ok(contrastBlock, '缺少 DeepSeek 的 prefers-contrast: more 块');

	const deepseekBlocks = [
		...contrastBlock.matchAll(/\.is-deepseek\s*\{([^{}]*)\}/g),
	].map((m) => m[1]);
	assert.ok(deepseekBlocks.length >= 2, '增强对比度块应同时覆盖浅色与深色 DeepSeek');

	for (const block of deepseekBlocks) {
		assert.match(block, /--ioto-tv-d-card-selected-border\s*:\s*var\(--ioto-tv-d-brand\)/);
		assert.match(
			block,
			/--ioto-tv-d-card-selected-ring\s*:\s*color-mix\(in srgb, var\(--ioto-tv-d-brand\) 45%, transparent\)/,
		);
	}
});
