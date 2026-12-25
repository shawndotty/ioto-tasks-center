import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const rawCss = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');

function findBlock(source, selectorPattern) {
	const re = new RegExp(`${selectorPattern}\\s*\\{([^{}]*)\\}`, 'm');
	const match = source.match(re);
	return match ? match[1] : null;
}

function sliceAllFrom(source, startPattern) {
	const re = new RegExp(startPattern, 'gm');
	const blocks = [];
	let match;
	while ((match = re.exec(source)) !== null) {
		const start = match.index;
		let depth = 0;
		let opened = false;
		for (let i = start; i < source.length; i++) {
			const ch = source[i];
			if (ch === '{') {
				depth++;
				opened = true;
			} else if (ch === '}') {
				depth--;
				if (opened && depth === 0) {
					blocks.push(source.slice(start, i + 1));
					break;
				}
			}
		}
	}
	return blocks;
}

function findBlockContaining(source, startPattern, needle) {
	const block = sliceAllFrom(source, startPattern).find((item) => item.includes(needle));
	assert.ok(block, `未找到包含 ${needle} 的 ${startPattern} 块`);
	return block;
}

test('抬层规则已合并到 pq+pt', () => {
	const block = findBlock(
		css,
		':is\\(\\.ioto-pq-view,\\s*\\.ioto-pt-view\\)\\.is-glass\\s*>\\s*\\*:not\\(\\.ioto-pq-time-popover\\)',
	);
	assert.ok(block, '缺少 pq+pt 合并的抬层选择器');
	assert.match(block, /position\s*:\s*relative\s*;/);
	assert.match(block, /z-index\s*:\s*1\s*;/);
	assert.equal(
		/\.ioto-pq-view\.is-glass\s*>\s*\*:not\(\.ioto-pq-time-popover\)/.test(css),
		false,
		'旧的 pq 单独抬层选择器应已移除',
	);
});

test('浮层仍被排除且自身绝对定位', () => {
	const layeringSelector = ':is(.ioto-pq-view, .ioto-pt-view).is-glass > *:not(.ioto-pq-time-popover)';
	assert.ok(
		css.replace(/\s+/g, ' ').includes(layeringSelector),
		'抬层选择器必须排除 .ioto-pq-time-popover',
	);
	const popover = findBlock(css, '\\.ioto-pq-time-popover');
	assert.ok(popover, '缺少 .ioto-pq-time-popover 规则');
	assert.match(popover, /position\s*:\s*absolute\s*;/);
	assert.match(popover, /z-index\s*:\s*30\s*;/);
});

test('Aurora 层参数未被误改', () => {
	const aurora = findBlock(
		css,
		':is\\(\\.ioto-task-view,\\s*\\.ioto-pq-view,\\s*\\.ioto-tasks-center-view,\\s*\\.ioto-pt-view\\)\\.is-glass::before',
	);
	assert.ok(aurora, '缺少共享玻璃 Aurora 背景层规则');
	assert.match(aurora, /z-index\s*:\s*0\s*;/);
	assert.match(aurora, /opacity\s*:\s*0\.9\s*;/);
});

test('卡片 token 三处就位', () => {
	const sharedGlass = findBlock(
		css,
		':is\\(\\.ioto-task-view,\\s*\\.ioto-pq-view,\\s*\\.ioto-tasks-center-view,\\s*\\.ioto-pt-view\\)\\.is-glass',
	);
	assert.ok(sharedGlass, '缺少共享玻璃 token 块');
	assert.match(
		sharedGlass,
		/--ioto-tv-glass-card\s*:\s*color-mix\(in srgb, var\(--background-primary\)\s+72%,\s*transparent\)\s*;/,
	);

	const lightGlass = findBlock(
		css,
		'\\.theme-light\\s+:is\\(\\.ioto-task-view,\\s*\\.ioto-pq-view,\\s*\\.ioto-tasks-center-view,\\s*\\.ioto-pt-view\\)\\.is-glass',
	);
	assert.ok(lightGlass, '缺少浅色主题玻璃 token 块');
	assert.match(
		lightGlass,
		/--ioto-tv-glass-card\s*:\s*color-mix\(in srgb,\s*var\(--background-primary\)\s+86%,\s*transparent\)\s*;/,
	);

	assert.match(css, /--ioto-pq-card\s*:\s*var\(--ioto-tv-glass-card\)\s*;/);
	assert.equal(
		/--ioto-pq-card\s*:\s*color-mix\([^;]*55%/.test(css),
		false,
		'--ioto-pq-card 不应再保留 55% 玻璃字面量',
	);

	const ptProjectCardOverride = findBlock(
		css,
		':is\\(\\.ioto-pq-view,\\s*\\.ioto-pt-view\\)\\.is-glass\\s+\\.ioto-pt-project-card',
	);
	assert.ok(
		ptProjectCardOverride,
		'玻璃档需覆盖核心 button 底，让 .ioto-pt-project-card 吃到 --ioto-pt-card',
	);
	assert.match(ptProjectCardOverride, /background\s*:\s*var\(--ioto-pt-card\)\s*;/);
});

test('兜底覆盖 pt', () => {
	const supportsBlock = findBlockContaining(
		css,
		String.raw`@supports\s+not\s*\([\s\S]*?\)\s*\{`,
		'--ioto-pq-panel',
	);
	const reducedBlock = findBlockContaining(
		css,
		String.raw`@media\s*\(prefers-reduced-transparency:\s*reduce\)\s*\{`,
		'--ioto-pq-panel',
	);

	for (const [label, block] of [
		['@supports not', supportsBlock],
		['prefers-reduced-transparency', reducedBlock],
	]) {
		const resetMatches = block.match(
			/:is\(\.ioto-pq-view,\s*\.ioto-pt-view\)\.is-glass\s*\{\s*--ioto-pq-panel:\s*var\(--background-primary\);/g,
		);
		assert.equal(
			resetMatches?.length ?? 0,
			1,
			`${label} 块的变量重置选择器应已扩到 pq+pt（各 1 次）`,
		);
		assert.equal(
			/^\s*\.ioto-pq-view\.is-glass\s*\{/m.test(block),
			false,
			`${label} 块不应残留 pq 单独变量重置选择器`,
		);
	}
});
