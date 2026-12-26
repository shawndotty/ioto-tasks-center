import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const rawCss = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');
const renderer = readFileSync(
	new URL('../src/views/period-trace/card-renderer.ts', import.meta.url),
	'utf8',
);

function findBlock(source, selectorPattern) {
	const re = new RegExp(`${selectorPattern}\\s*\\{([^{}]*)\\}`, 'm');
	const match = source.match(re);
	return match ? match[1] : null;
}

test('项目卡顶行右侧始终展示 totalTaskCount 总数', () => {
	assert.match(renderer, /card\.totalTaskCount/);
	assert.match(renderer, /ioto-pt-project-card__total/);
	assert.match(renderer, /periodTrace\.metric\.taskFilesTotal/);
	assert.equal(
		renderer.includes('card.taskCount !== card.inBoundsTaskCount'),
		false,
		'总数不再按 taskCount !== inBoundsTaskCount 条件渲染',
	);
});

test('项目卡底部始终渲染日期 footer 且保留完整时间 title', () => {
	const footSection = renderer.slice(
		renderer.indexOf("ioto-pt-project-card__foot"),
	);
	assert.match(footSection, /periodTrace\.metric\.lastUpdated/);
	assert.match(footSection, /formatLocalDateTime\(card\.lastActivityMs\)/);
	assert.equal(
		renderer.includes('ioto-pt-project-card__meta-item'),
		false,
		'顶行右侧不再渲染最后更新 meta-item',
	);
});

test('顶部总数与底部日期 footer 样式契约', () => {
	const total = findBlock(css, '\\.ioto-pt-project-card__total');
	assert.ok(total, '缺少 .ioto-pt-project-card__total 规则');
	assert.match(total, /color\s*:\s*var\(--text-muted\)\s*;/);
	assert.match(total, /font-size\s*:\s*var\(--font-ui-smaller\)\s*;/);
	assert.match(total, /font-variant-numeric\s*:\s*tabular-nums\s*;/);
	assert.match(total, /margin-inline-start\s*:\s*auto\s*;/);
	assert.match(total, /text-align\s*:\s*end\s*;/);

	const foot = findBlock(css, '\\.ioto-pt-project-card__foot');
	assert.ok(foot, '缺少 .ioto-pt-project-card__foot 规则');
	assert.match(foot, /border-top\s*:\s*1px solid color-mix\(in srgb, var\(--text-normal\) 8%, transparent\)\s*;/);
	assert.match(foot, /padding-top\s*:\s*4px\s*;/);
	assert.match(foot, /color\s*:\s*var\(--text-muted\)\s*;/);
	assert.match(foot, /font-variant-numeric\s*:\s*tabular-nums\s*;/);
});

test('极窄卡统计条 2×2 兜底仍在', () => {
	const container = css.match(
		/@container\s*\(max-width:\s*229px\)\s*\{([\s\S]*?)\n\}/,
	);
	assert.ok(container, '缺少 @container (max-width: 229px) 块');
	assert.match(container[1], /\.ioto-pt-project-card__stats\s*\{[\s\S]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)\s*;/);
});

test('项目卡局部 padding 覆盖为 12px 10px 且不改共享 token', () => {
	const card = findBlock(css, '\\.ioto-pt-project-card');
	assert.ok(card, '缺少 .ioto-pt-project-card 局部覆盖规则');
	assert.match(card, /padding\s*:\s*12px\s+10px\s*;/);

	// 共享 token 定义未被改动（避免扩散到 L2 与四象限）：
	assert.match(css, /--ioto-pq-card-pad\s*:\s*8px\s+10px\s*;/);
	assert.match(css, /--ioto-pt-card-pad\s*:\s*var\(--ioto-pq-card-pad\)\s*;/);
});
