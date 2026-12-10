// task-tabs-renderer 间接 import 了 task-list-queries.ts → settings.ts → 设置页各分节，
// 这条链会静态继承 obsidian 的 Modal / Setting 等基类。复用通用 stub 提供这些类，
// 只覆盖 setIcon 让本测试的 DOM 断言能读到 iconName。
export * from './obsidian.mjs';

export function setIcon(element, iconName) {
	element.iconName = iconName;
}
