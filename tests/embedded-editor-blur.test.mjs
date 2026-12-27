import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';

const jiti = createJiti(import.meta.url, { moduleCache: false });
const {
	isOverlayFocusTarget,
	OVERLAY_FOCUS_SELECTOR,
	isOverlayFocusGuardTarget,
	OVERLAY_FOCUS_GUARD_SELECTOR,
	EDITOR_LINK_FOCUS_GUARD_SELECTOR,
	isEditorLinkFocusGuardTarget,
} = await jiti.import('../src/views/ioto-task/embedded-editor.ts');

// 只锁「选择器契约 + null/异常兜底」；defer 时序与真实提交语义靠真机验证
// （Plan-20261003-101010 §5.5、Research-20261003-100337 §3.2）。

test('OVERLAY_FOCUS_SELECTOR：契约覆盖 modal / suggestion / prompt 三类浮层与灯箱', () => {
	assert.equal(typeof OVERLAY_FOCUS_SELECTOR, 'string');
	for (const cls of [
		'.modal-container',
		'.suggestion-container',
		'.prompt',
		// 核心灯箱：showImage 会把焦点交给 .lightbox 并主动 blur 编辑器；
		// 不放行就会在点「放大」时提交并销毁编辑器（Research-20261031-061126 §四·R2）。
		'.lightbox',
	]) {
		assert.ok(
			OVERLAY_FOCUS_SELECTOR.includes(cls),
			`选择器应包含 ${cls}`,
		);
	}
});

test('isOverlayFocusTarget：命中选择器 → true', () => {
	assert.equal(
		isOverlayFocusTarget({ closest: () => ({}) }),
		true,
	);
	// 模拟真实 .closest：只在匹配到 modal-container 时返回元素
	assert.equal(
		isOverlayFocusTarget({
			closest: (s) => (s.includes('modal-container') ? {} : null),
		}),
		true,
	);
	assert.equal(
		isOverlayFocusTarget({
			closest: (s) => (s.includes('suggestion-container') ? {} : null),
		}),
		true,
	);
	assert.equal(
		isOverlayFocusTarget({
			closest: (s) => (s.includes('.prompt') ? {} : null),
		}),
		true,
	);
});

test('isOverlayFocusTarget：不落浮层（body / 卡片）→ false', () => {
	assert.equal(
		isOverlayFocusTarget({ closest: () => null }),
		false,
	);
});

test('isOverlayFocusTarget：null / undefined / 无 closest → false', () => {
	assert.equal(isOverlayFocusTarget(null), false);
	assert.equal(isOverlayFocusTarget(undefined), false);
	assert.equal(isOverlayFocusTarget({}), false);
	// 纯文本节点这类没有 closest 的对象
	assert.equal(isOverlayFocusTarget({ nodeType: 3 }), false);
	// closest 不是函数
	assert.equal(isOverlayFocusTarget({ closest: 'not-a-function' }), false);
});

test('isOverlayFocusTarget：closest 抛异常 → false（防御性）', () => {
	assert.equal(
		isOverlayFocusTarget({
			closest: () => {
				throw new Error('boom');
			},
		}),
		false,
	);
});

test('OVERLAY_FOCUS_GUARD_SELECTOR：契约覆盖宿主 quickPanel 与卡片动作按钮', () => {
	assert.equal(typeof OVERLAY_FOCUS_GUARD_SELECTOR, 'string');
	assert.ok(OVERLAY_FOCUS_GUARD_SELECTOR.includes('.ioto-quick-panel'));
	// 卡片动作按钮点击前保焦，否则出链 / 条目控制命令落空
	// （Plan-20261005-111411 §三 步骤 5）。
	assert.ok(
		OVERLAY_FOCUS_GUARD_SELECTOR.includes(
			'.ioto-task-view__card-action-btn',
		),
	);
	// 编辑态内点本卡勾选框要保焦，否则 blur 提交先销毁编辑器（Report-20261007-092357）。
	// 必须带 `.is-editing` 限定：非编辑态 / 别的卡的勾选框仍走原 blur 语义。
	assert.ok(
		OVERLAY_FOCUS_GUARD_SELECTOR.includes(
			'.ioto-task-view__card.is-editing .ioto-task-view__card-checkbox',
		),
	);
	// 编辑态嵌入动作条（核心「放大」/「编辑区块」+ Text Popup 图标）：mousedown
	// 会带走焦点 → blur 提交销毁编辑器 → mouseup 打空、click 根本不派发
	// （Research-20261031-061126 §三）。同样必须带 `.is-editing` 限定。
	// mock 只验证「选择器串里有没有这个词」，作用域语义靠真机清单兜底。
	assert.ok(
		OVERLAY_FOCUS_GUARD_SELECTOR.includes(
			'.ioto-task-view__card.is-editing .embed-actions',
		),
	);
	// 续写编辑态：`.is-editing` 挂在 `.card-continuation` 上、卡片只带 is-selected，
	// 上面那条卡片限定命中不到 → 续写区三图标全哑（Research-20261102-051140 §四·C1）。
	// 之所以要单列一条，是因为三个编辑宿主用的是同一个 mountEmbeddedEditor，
	// 而 closest() 只能从元素向上找，容器的 `.is-editing` 宿主各不相同。
	assert.ok(
		OVERLAY_FOCUS_GUARD_SELECTOR.includes(
			'.ioto-task-view__card-continuation.is-editing .embed-actions',
		),
	);
	// 节正文编辑态同款（`.is-editing` 在 `.ioto-task-view__section` 上）。
	assert.ok(
		OVERLAY_FOCUS_GUARD_SELECTOR.includes(
			'.ioto-task-view__section.is-editing .embed-actions',
		),
	);
});

test('isOverlayFocusGuardTarget：续写编辑态嵌入动作条 → true', () => {
	assert.equal(
		isOverlayFocusGuardTarget({
			closest: (s) =>
				s.includes('.ioto-task-view__card-continuation.is-editing')
					? {}
					: null,
		}),
		true,
	);
});

test('isOverlayFocusGuardTarget：命中嵌入动作条图标 → true', () => {
	assert.equal(
		isOverlayFocusGuardTarget({
			closest: (s) => (s.includes('.embed-actions') ? {} : null),
		}),
		true,
	);
});

test('isOverlayFocusTarget：灯箱抢焦点 → true（放行、不提交）', () => {
	assert.equal(
		isOverlayFocusTarget({
			closest: (s) => (s.includes('.lightbox') ? {} : null),
		}),
		true,
	);
});

test('isOverlayFocusGuardTarget：命中 quickPanel → true', () => {
	assert.equal(
		isOverlayFocusGuardTarget({
			closest: (s) => (s.includes('ioto-quick-panel') ? {} : null),
		}),
		true,
	);
});

test('isOverlayFocusGuardTarget：命中卡片动作按钮 → true', () => {
	assert.equal(
		isOverlayFocusGuardTarget({
			closest: (s) =>
				s.includes('ioto-task-view__card-action-btn') ? {} : null,
		}),
		true,
	);
});

test('isOverlayFocusGuardTarget：不落 quickPanel（body / 卡片）→ false', () => {
	assert.equal(isOverlayFocusGuardTarget({ closest: () => null }), false);
	// 注意：modal / suggestion 不属保焦点目标——它们本就该让编辑器提交
	assert.equal(
		isOverlayFocusGuardTarget({
			closest: (s) => (s.includes('modal-container') ? {} : null),
		}),
		false,
	);
});

test('isOverlayFocusGuardTarget：null / 无 closest / 抛异常 → false（防御性）', () => {
	assert.equal(isOverlayFocusGuardTarget(null), false);
	assert.equal(isOverlayFocusGuardTarget(undefined), false);
	assert.equal(isOverlayFocusGuardTarget({}), false);
	assert.equal(isOverlayFocusGuardTarget({ nodeType: 3 }), false);
	assert.equal(isOverlayFocusGuardTarget({ closest: 'not-a-function' }), false);
	assert.equal(
		isOverlayFocusGuardTarget({
			closest: () => {
				throw new Error('boom');
			},
		}),
		false,
	);
});

// 链接焦点守卫（由来：[[Research-20261012-143254]] §4.1、[[Plan-20261012-151027]] §3；
// 收窄依据：[[Research-20261227-075024]]、[[Plan-20261227-075450]] §3.3）：
// 只锁选择器契约 + null/异常兜底；真实 mousedown 时序与是否 blur 走真机验收
// （与文件头部既有约定一致）。
// 注意：按逗号拆分后做精确 token 比较，避免 `a.external-link` 与 `.external-link` 子串误判。
const guardSelectorTokens = EDITOR_LINK_FOCUS_GUARD_SELECTOR.split(',').map((t) =>
	t.trim(),
);
// 模拟真实 `closest`：选择器列表按逗号拆分后做精确 token 匹配
const closestMatchingToken = (token) => (s) =>
	s
		.split(',')
		.map((t) => t.trim())
		.includes(token)
		? {}
		: null;

test('EDITOR_LINK_FOCUS_GUARD_SELECTOR：契约只含渲染态可点击链接（.cm-underline / a.internal-link / a.external-link）', () => {
	assert.equal(typeof EDITOR_LINK_FOCUS_GUARD_SELECTOR, 'string');
	assert.deepEqual(guardSelectorTokens, [
		'.cm-underline',
		'a.internal-link',
		'a.external-link',
	]);
	for (const cls of [
		'.cm-underline',
		'a.internal-link',
		'a.external-link',
	]) {
		assert.ok(
			guardSelectorTokens.includes(cls),
			`选择器应包含 ${cls}`,
		);
	}
});

test('EDITOR_LINK_FOCUS_GUARD_SELECTOR：契约不含源码态 markdown token 类', () => {
	for (const cls of [
		'.cm-link',
		'.cm-hmd-internal-link',
		'.cm-url',
		'.external-link',
	]) {
		assert.ok(
			!guardSelectorTokens.includes(cls),
			`选择器不应包含源码态 token 类 ${cls}`,
		);
	}
});

test('isEditorLinkFocusGuardTarget：命中渲染态链接装饰 / 链接 a → true', () => {
	for (const token of ['.cm-underline', 'a.internal-link', 'a.external-link']) {
		assert.equal(
			isEditorLinkFocusGuardTarget({
				closest: closestMatchingToken(token),
			}),
			true,
			`应命中 ${token}`,
		);
	}
});

test('isEditorLinkFocusGuardTarget：普通正文 / 标签 span / 源码态 token 类不命中 → false', () => {
	assert.equal(isEditorLinkFocusGuardTarget({ closest: () => null }), false);
	// 标签 span（.cm-hashtag*）无 draggable，本就不该被拦
	assert.equal(
		isEditorLinkFocusGuardTarget({
			closest: (s) => (s.includes('cm-hashtag') ? {} : null),
		}),
		false,
	);
	// 源码态 markdown token 类：无 .cm-underline，必须放行给 CM6 落光标
	for (const token of [
		'.cm-hmd-internal-link',
		'.cm-link',
		'.cm-url',
		'.external-link',
	]) {
		assert.equal(
			isEditorLinkFocusGuardTarget({
				closest: closestMatchingToken(token),
			}),
			false,
			`源码态 token 类 ${token} 不应命中`,
		);
	}
});

test('isEditorLinkFocusGuardTarget：null / 无 closest / 抛异常 → false（防御性）', () => {
	assert.equal(isEditorLinkFocusGuardTarget(null), false);
	assert.equal(isEditorLinkFocusGuardTarget(undefined), false);
	assert.equal(isEditorLinkFocusGuardTarget({}), false);
	assert.equal(isEditorLinkFocusGuardTarget({ nodeType: 3 }), false);
	assert.equal(
		isEditorLinkFocusGuardTarget({ closest: 'not-a-function' }),
		false,
	);
	assert.equal(
		isEditorLinkFocusGuardTarget({
			closest: () => {
				throw new Error('boom');
			},
		}),
		false,
	);
});
