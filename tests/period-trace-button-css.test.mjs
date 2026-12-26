import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const rawCss = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const css = rawCss.replace(/\/\*[\s\S]*?\*\//g, '');
const PREFIX = 'button:not(.clickable-icon)';
const SOURCES = ['card-renderer.ts', 'header.ts', 'search-bar.ts'];

function collectButtonClasses() {
	const classes = new Set();
	for (const file of SOURCES) {
		const source = readFileSync(
			new URL(`../src/views/period-trace/${file}`, import.meta.url),
			'utf8',
		);
		let idx = source.indexOf("createEl('button'");
		while (idx !== -1) {
			const start = source.indexOf('{', idx);
			let depth = 0;
			let end = start;
			for (; end < source.length; end++) {
				if (source[end] === '{') depth++;
				else if (source[end] === '}') {
					depth--;
					if (depth === 0) break;
				}
			}
			const block = source.slice(start, end + 1);
			const clsMatch = block.match(/cls:\s*(?:'([^']*)'|`([^`]*)`)/);
			if (clsMatch) {
				const raw = (clsMatch[1] ?? clsMatch[2]).replace(/\$\{[^}]*\}/g, ' ');
				const tokens = raw.split(/\s+/).filter(Boolean);
				if (!tokens.includes('clickable-icon')) {
					for (const token of tokens) {
						const normalized = token.replace(/-+$/, '');
						if (/^ioto-pt-[a-z0-9_-]+$/i.test(normalized)) classes.add(normalized);
					}
				}
			}
			idx = source.indexOf("createEl('button'", end);
		}
	}
	return [...classes];
}

test('项目轨迹原生按钮规则必须带 button:not(.clickable-icon) 提权前缀', () => {
	const classes = collectButtonClasses();
	assert.ok(classes.length > 0, '未扫描到任何项目轨迹按钮类名');

	for (const cls of classes) {
		const selectorRe = new RegExp(
			`${PREFIX.replace(/[()]/g, '\\$&')}[^{}]*\\.${cls}(?![a-z0-9_-])`,
			'm',
		);
		assert.match(
			css,
			selectorRe,
			`${cls} 缺少 ${PREFIX} 提权规则，会被核心按钮基线覆盖`,
		);
	}
});

test('提权后的按钮基础规则显式声明 box-shadow 与 height', () => {
	const classes = collectButtonClasses();
	for (const cls of classes) {
		const ruleRe = new RegExp(
			`${PREFIX.replace(/[()]/g, '\\$&')}\\.${cls}\\s*\\{([^{}]*)\\}`,
			'm',
		);
		const match = css.match(ruleRe);
		if (!match) continue; // 修饰类（如 ioto-pt-task-card__open）：由组合选择器承接，无独立基础规则
		assert.match(match[1], /box-shadow\s*:/, `${cls} 提权基础规则缺少 box-shadow 声明`);
		assert.match(match[1], /height\s*:/, `${cls} 提权基础规则缺少 height 声明`);
	}
});
