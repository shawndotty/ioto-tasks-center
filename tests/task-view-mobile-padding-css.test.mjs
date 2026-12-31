import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const rawCss = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');

const SKINS = ['glass', 'modern', 'simple', 'morandi', 'sage', 'nebula', 'deepseek'];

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
					blocks.push({ start, text: source.slice(start, i + 1) });
					break;
				}
			}
		}
	}
	return blocks;
}

function findPhoneBasePaddingRule() {
	const blocks = sliceAllFrom(css, '\\.is-phone\\s+\\.ioto-task-view\\s*\\{');
	const rule = blocks.find((item) => item.text.includes('--view-top-spacing-markdown'));
	assert.ok(rule, '缺少带 --view-top-spacing-markdown 的 .is-phone .ioto-task-view 规则');
	return rule;
}

function findRuleBody(source, selectorPattern) {
	const re = new RegExp(`(?:^|\\})\\s*${selectorPattern}\\s*\\{([^{}]*)\\}`, 'm');
	const match = source.match(re);
	return match ? match[1] : null;
}

test('手机端视图根顶部恢复 12px，顶部间距 token 仍归零', () => {
	const rule = findPhoneBasePaddingRule();
	const body = rule.text.slice(rule.text.indexOf('{') + 1, rule.text.lastIndexOf('}'));

	assert.match(body, /padding\s*:\s*var\(--size-4-3,\s*12px\)\s+0\s+0\s*;/);
	assert.match(body, /--view-top-spacing-markdown\s*:\s*0\s*;/);
	assert.doesNotMatch(body, /(?:^|[;\s])padding\s*:\s*0\s*;/);
});

test('手机端视图根保留贴住顶栏底边的 margin-top 规则，任务中心不再覆盖 padding-top', () => {
	const marginBody = findRuleBody(
		css,
		'\\.is-phone\\s+\\.mod-root\\s+\\.workspace-leaf-content\\s+\\.view-content:is\\(\\.ioto-task-view,\\s*\\.ioto-tasks-center-view\\)',
	);
	assert.ok(marginBody, '缺少手机端视图根 margin-top 贴顶规则');
	assert.match(
		marginBody,
		/margin-top\s*:\s*calc\(var\(--view-top-spacing\)\s*-\s*var\(--size-4-2,\s*8px\)\)\s*;/,
	);

	const centerRoot = findRuleBody(
		css,
		'\\.is-phone\\s+\\.mod-root\\s+\\.workspace-leaf-content\\s+\\.view-content\\.ioto-tasks-center-view',
	);
	assert.ok(!centerRoot || !/padding-top\s*:\s*0\s*;/.test(centerRoot), '任务中心根不应再 padding-top 归零');

	const compactToolbar = findRuleBody(
		css,
		'\\.is-phone\\s+\\.ioto-tasks-center__compact-toolbar',
	);
	assert.ok(
		!compactToolbar || !/padding-top\s*:\s*0\s*;/.test(compactToolbar),
		'手机端紧凑工具栏不应再 padding-top 归零',
	);
});

test('手机端 padding 规则位于七档主题皮肤段之后（源序赢同特异度）', () => {
	const rule = findPhoneBasePaddingRule();
	for (const skin of SKINS) {
		const skinRe = new RegExp(
			`:is\\(\\.ioto-task-view,\\s*\\.ioto-pq-view,\\s*\\.ioto-tasks-center-view,\\s*\\.ioto-pt-view\\)\\.is-${skin}\\s*\\{`,
			'm',
		);
		const skinIdx = css.search(skinRe);
		assert.ok(skinIdx >= 0, `未找到 .is-${skin} 皮肤根段`);
		assert.ok(
			rule.start > skinIdx,
			`.is-phone .ioto-task-view 规则必须位于 .is-${skin} 皮肤段之后`,
		);
	}
});

test('手机端滚动区与工具栏补偿规则仍保留（键盘修复未被回退）', () => {
	const scroll = findRuleBody(
		css,
		'\\.is-phone\\s+\\.ioto-task-view\\s+\\.ioto-task-view__scroll',
	);
	assert.ok(scroll, '缺少手机端 .ioto-task-view__scroll 补偿规则');
	assert.match(scroll, /padding-inline\s*:/);
	assert.match(scroll, /padding-bottom\s*:\s*var\(--view-bottom-spacing,\s*96px\)\s*;/);

	const toolbar = findRuleBody(css, '\\.is-phone\\s+\\.ioto-task-view__toolbar');
	assert.ok(toolbar, '缺少手机端 .ioto-task-view__toolbar 补偿规则');
	assert.match(toolbar, /padding-inline\s*:\s*calc\(var\(--ioto-tv-pad-x\)\s*\+\s*12px\)\s*;/);
});

test('顶部留白仅作用于手机端，桌面端既有规则未被改动', () => {
	const allPaddingBlocks = sliceAllFrom(css, '[^{}]+\\{');
	const topPaddingRules = allPaddingBlocks.filter((item) =>
		/padding\s*:\s*var\(--size-4-3,\s*12px\)\s+0\s+0\s*;/.test(item.text),
	);
	assert.ok(topPaddingRules.length > 0, '缺少顶部 12px 的 padding 规则');
	for (const rule of topPaddingRules) {
		const selector = rule.text.slice(0, rule.text.indexOf('{'));
		assert.match(
			selector,
			/\.is-phone\s+\.ioto-task-view/,
			`顶部 12px 规则必须限定在 .is-phone 下：${selector.trim()}`,
		);
	}

	const tokenBlocks = allPaddingBlocks.filter((item) =>
		/--view-top-spacing-markdown\s*:\s*0\s*;/.test(item.text),
	);
	for (const rule of tokenBlocks) {
		const selector = rule.text.slice(0, rule.text.indexOf('{'));
		assert.match(
			selector,
			/\.is-phone/,
			`--view-top-spacing-markdown 归零规则必须限定在 .is-phone 下：${selector.trim()}`,
		);
	}
});

test('不按主题特判手机端视图根顶部 padding', () => {
	const themed = sliceAllFrom(
		css,
		`\\.is-phone\\s+\\.ioto-task-view\\.is-(?:${SKINS.join('|')})(?=[\\s,{])[^{}]*\\{`,
	);
	for (const rule of themed) {
		assert.doesNotMatch(rule.text, /padding-top\s*:/);
		assert.doesNotMatch(rule.text, /padding\s*:\s*var\(--size-4-3/);
	}
});
