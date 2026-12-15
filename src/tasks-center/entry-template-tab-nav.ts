export type EntryTemplateSyntaxTab = 'preview' | 'quickref';

export const ENTRY_TEMPLATE_SYNTAX_TABS: readonly EntryTemplateSyntaxTab[] = [
	'preview',
	'quickref',
];

export function resolveEntryTemplateTabKey(
	key: string,
	activeIndex: number,
): number | null {
	const count = ENTRY_TEMPLATE_SYNTAX_TABS.length;
	if (key === 'ArrowRight') {
		return (activeIndex + 1) % count;
	}
	if (key === 'ArrowLeft') {
		return (activeIndex - 1 + count) % count;
	}
	if (key === 'Home') {
		return 0;
	}
	if (key === 'End') {
		return count - 1;
	}
	return null;
}
