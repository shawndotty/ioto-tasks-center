/**
 * 标题链接 / Block 链接创建任务与条目模板的适配层（[[Plan-20261218-102324]] §4.2）。
 *
 * - 只读定位（`resolveCursorHeading` / `resolveCursorBlock` / `resolveCursorNoteLinkKind` /
 *   `appendNoteLinkMenuItems`）不写盘、不补 ID。
 * - 副作用只发生在用户确认之后：绑定走 `bindSourceNoteToTask`，补写 Block ID 只用
 *   `editor.replaceRange`（可撤销），任务写入复用 `linked-task-actions.ts` 的共享文本内核。
 */

import {
	Notice,
	type App,
	type CachedMetadata,
	type Editor,
	type Menu,
	type TFile,
} from 'obsidian';

import { t } from '../lang/helpter';
import { ConfirmModal } from '../ui/confirmModal';
import {
	bindSourceNoteToTask,
	pickTaskFile,
	resolveLinkedTask,
	runCreateTaskFromLinkedText,
	runInsertEntryTemplateFromLinkedText,
} from './linked-task-actions';
import {
	buildBlockIdSuffix,
	buildBlockWikilink,
	buildHeadingWikilink,
	countMatchingHeadings,
	generateBlockId,
	sanitizeHeadingForLink,
	stripTrailingBlockId,
} from './note-link-target';
import { isTaskSwitchTargetFile } from './task-note-menu';
import type { EntryTemplateConfig } from './task-entry-template';

export type NoteLinkSource = 'heading' | 'block';
export type NoteLinkOutput = 'create-task' | 'insert-entry-template';
export type NoteLinkCommandId =
	| 'itc-create-task-from-heading-link'
	| 'itc-insert-entry-template-from-heading-link'
	| 'itc-create-task-from-block-link'
	| 'itc-insert-entry-template-from-block-link';

export interface NoteLinkCommandContext {
	app: App;
	sourceFile: TFile;
	editor: Editor;
	tasksRootPath: string;
	entryTemplateConfig: EntryTemplateConfig;
}

export interface HeadingCursorTarget {
	heading: string;
	sanitized: string;
	line: number;
	hasTrailingBlockId: boolean;
	trailingBlockId: string | null;
	duplicate: boolean;
}

export interface BlockCursorTarget {
	startLine: number;
	endLine: number;
	blockType: string;
	existingBlockId: string | null;
}

export interface NoteLinkResolvedTarget {
	linkKind: 'heading' | 'block';
	heading: string;
	sanitizedHeading: string;
	blockId: string | null;
	needsBlockId: boolean;
	blockEndLine: number | null;
	blockType: string | undefined;
}

export interface NoteLinkMenuOptions {
	kind: 'heading' | 'block';
	onRun: (commandId: NoteLinkCommandId) => void;
}

const HEADING_LINE_PATTERN = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*\s*$/;

const IGNORED_HEADING_SECTION_TYPES: ReadonlySet<string> = new Set([
	'code',
	'yaml',
	'table',
]);

function parseHeadingLine(lineText: string): string | null {
	const match = HEADING_LINE_PATTERN.exec(lineText);
	if (!match) {
		return null;
	}
	return match[2] ?? '';
}

function isLineInIgnoredSection(
	cache: CachedMetadata | null,
	line: number,
): boolean {
	const sections = cache?.sections ?? [];
	return sections.some(
		(section) =>
			IGNORED_HEADING_SECTION_TYPES.has(section.type) &&
			section.position.start.line <= line &&
			line <= section.position.end.line,
	);
}

function findSectionAtLine(
	cache: CachedMetadata | null,
	line: number,
) {
	const sections = cache?.sections ?? [];
	return sections.find(
		(section) =>
			section.position.start.line <= line &&
			line <= section.position.end.line,
	);
}

function findInnermostListItem(
	items: NonNullable<CachedMetadata['listItems']>,
	line: number,
) {
	let best: (typeof items)[number] | null = null;
	let bestSpan = Number.POSITIVE_INFINITY;
	for (const item of items) {
		const start = item.position.start.line;
		const end = item.position.end.line;
		if (start > line || end < line) {
			continue;
		}
		const span = end - start;
		if (
			span < bestSpan ||
			(span === bestSpan &&
				best !== null &&
				start > best.position.start.line)
		) {
			best = item;
			bestSpan = span;
		}
	}
	return best;
}

function resolveExistingBlockId(
	cache: CachedMetadata | null,
	editor: Editor,
	startLine: number,
	endLine: number,
): string | null {
	const lineText = editor.getLine(endLine) ?? '';
	const fromEditor = stripTrailingBlockId(lineText).blockId;
	if (fromEditor) {
		return fromEditor;
	}

	const blocks = cache?.blocks;
	if (!blocks) {
		return null;
	}
	let containedId: string | null = null;
	for (const [key, block] of Object.entries(blocks)) {
		const start = block.position.start.line;
		const end = block.position.end.line;
		if (start === startLine && end === endLine) {
			return block.id || key;
		}
		if (
			containedId === null &&
			start >= startLine &&
			end <= endLine
		) {
			containedId = block.id || key;
		}
	}
	return containedId;
}

/**
 * 只读定位光标所在标题行（优先 metadataCache，滞后时回退解析编辑器行）。
 * 清洗后为空仍返回目标（`sanitized === ''`），由门控与执行路径给出提示。
 */
export function resolveCursorHeading(
	app: App,
	file: TFile,
	editor: Editor,
): HeadingCursorTarget | null {
	const line = editor.getCursor().line;
	const cache = app.metadataCache.getFileCache(file);
	const headings = cache?.headings ?? [];
	const cached = headings.find(
		(heading) => heading.position.start.line === line,
	);
	const lineText = editor.getLine(line) ?? '';
	const parsedLine = parseHeadingLine(lineText);

	if (!cached) {
		if (parsedLine === null) {
			return null;
		}
		if (isLineInIgnoredSection(cache, line)) {
			return null;
		}
	}

	const rawHeading = cached ? cached.heading : parsedLine ?? '';
	const stripped = stripTrailingBlockId(rawHeading);
	const parsedStripped =
		parsedLine !== null ? stripTrailingBlockId(parsedLine) : null;
	const heading = stripped.text;
	const trailingBlockId =
		parsedStripped?.blockId ?? stripped.blockId;
	const sanitized = sanitizeHeadingForLink(heading);
	const cachedMatches = countMatchingHeadings(headings, heading);
	const duplicate = cached
		? cachedMatches > 1
		: cachedMatches >= 1;

	return {
		heading,
		sanitized,
		line,
		hasTrailingBlockId: trailingBlockId !== null,
		trailingBlockId,
		duplicate,
	};
}

/**
 * 只读定位光标所在 Block（标题行由调用方按标题路径处理）。
 * list 取包含光标行的最内层 listItem；缓存缺失时按连续非空行回退为段落。
 */
export function resolveCursorBlock(
	app: App,
	file: TFile,
	editor: Editor,
): BlockCursorTarget | null {
	const line = editor.getCursor().line;
	const lineText = editor.getLine(line) ?? '';
	if (lineText.trim().length === 0) {
		return null;
	}
	if (parseHeadingLine(lineText) !== null) {
		return null;
	}

	const cache = app.metadataCache.getFileCache(file);
	const section = findSectionAtLine(cache, line);
	if (section) {
		if (section.type === 'yaml' || section.type === 'heading') {
			return null;
		}
		if (section.type === 'list') {
			const item = findInnermostListItem(
				cache?.listItems ?? [],
				line,
			);
			if (item) {
				const startLine = item.position.start.line;
				const endLine = item.position.end.line;
				return {
					startLine,
					endLine,
					blockType: 'list',
					existingBlockId:
						item.id ??
						resolveExistingBlockId(
							cache,
							editor,
							startLine,
							endLine,
						),
				};
			}
		}
		const startLine = section.position.start.line;
		const endLine = section.position.end.line;
		return {
			startLine,
			endLine,
			blockType: section.type,
			existingBlockId: resolveExistingBlockId(
				cache,
				editor,
				startLine,
				endLine,
			),
		};
	}

	let startLine = line;
	while (
		startLine > 0 &&
		(editor.getLine(startLine - 1) ?? '').trim().length > 0
	) {
		startLine -= 1;
	}
	let endLine = line;
	const lineCount = editor.lineCount();
	while (
		endLine + 1 < lineCount &&
		(editor.getLine(endLine + 1) ?? '').trim().length > 0
	) {
		endLine += 1;
	}
	return {
		startLine,
		endLine,
		blockType: 'paragraph',
		existingBlockId: resolveExistingBlockId(
			cache,
			editor,
			startLine,
			endLine,
		),
	};
}

/** 命令门控与右键菜单共用的只读分类：标题行优先，其次 Block，否则 null。 */
export function resolveCursorNoteLinkKind(
	app: App,
	file: TFile,
	editor: Editor,
): 'heading' | 'block' | null {
	const heading = resolveCursorHeading(app, file, editor);
	if (heading && heading.sanitized.length > 0) {
		return 'heading';
	}
	if (!heading && resolveCursorBlock(app, file, editor)) {
		return 'block';
	}
	return null;
}

/** 向编辑器右键菜单追加与当前光标类型匹配的两项（不置灰，点击后走绑定流程）。 */
export function appendNoteLinkMenuItems(
	menu: Menu,
	options: NoteLinkMenuOptions,
): void {
	const isHeading = options.kind === 'heading';
	menu.addItem((item) =>
		item
			.setTitle(
				t(
					isHeading
						? 'noteLink.menu.createTaskFromHeading'
						: 'noteLink.menu.createTaskFromBlock',
				),
			)
			.setIcon('plus')
			.onClick(() =>
				options.onRun(
					isHeading
						? 'itc-create-task-from-heading-link'
						: 'itc-create-task-from-block-link',
				),
			),
	);
	menu.addItem((item) =>
		item
			.setTitle(
				t(
					isHeading
						? 'noteLink.menu.useEntryTemplateFromHeading'
						: 'noteLink.menu.useEntryTemplateFromBlock',
				),
			)
			.setIcon('file-plus')
			.onClick(() =>
				options.onRun(
					isHeading
						? 'itc-insert-entry-template-from-heading-link'
						: 'itc-insert-entry-template-from-block-link',
				),
			),
	);
}

/**
 * 解析并必要时建立绑定，返回目标任务文件。
 * - 失效绑定：提示重新绑定，返回 null；
 * - 未绑定：弹任务文件选择器，选中后一步绑定并直接返回该文件；
 * - 取消 / 无候选：返回 null，零改动。
 */
export async function ensureLinkedTargetFile(
	app: App,
	sourceFile: TFile,
	tasksRootPath: string,
): Promise<TFile | null> {
	const resolved = resolveLinkedTask(app, sourceFile, tasksRootPath);
	if (resolved.status === 'ok') {
		return resolved.file;
	}
	if (resolved.status === 'invalid') {
		new Notice(t('notice.linkedTask.invalidBinding'));
		return null;
	}

	const candidates = app.vault
		.getMarkdownFiles()
		.filter((file) => isTaskSwitchTargetFile(file, tasksRootPath));
	if (candidates.length === 0) {
		new Notice(t('notice.linkedTask.noTaskFile'));
		return null;
	}
	const picked = await pickTaskFile(app, candidates);
	if (!picked) {
		return null;
	}
	await bindSourceNoteToTask(app, sourceFile, picked);
	new Notice(t('notice.linkedTask.bound', [picked.basename]));
	return picked;
}

async function confirmDuplicateHeading(
	app: App,
	heading: string,
): Promise<boolean> {
	return new ConfirmModal(app, t('modal.noteLinkDuplicateHeading.title'), {
		descriptionText: t('modal.noteLinkDuplicateHeading.desc', [heading]),
		confirmButtonText: t('modal.noteLinkDuplicateHeading.confirm'),
		cancelButtonText: t('modal.cancel'),
	}).openAndConfirm();
}

/**
 * 只读定位 + 重复标题确认，产出本次链接目标。
 * 重复标题确认改用 Block 链接；取消返回 null（零改动）。
 */
export async function resolveEffectiveLinkTarget(
	app: App,
	file: TFile,
	editor: Editor,
	source: NoteLinkSource,
): Promise<NoteLinkResolvedTarget | null> {
	const headingTarget = resolveCursorHeading(app, file, editor);
	if (source === 'heading' || headingTarget !== null) {
		if (headingTarget === null) {
			return null;
		}
		if (headingTarget.sanitized.length === 0) {
			new Notice(t('notice.noteLink.emptyHeading'));
			return null;
		}

		let useBlockLink = false;
		if (headingTarget.duplicate) {
			const confirmed = await confirmDuplicateHeading(
				app,
				headingTarget.heading,
			);
			if (!confirmed) {
				return null;
			}
			useBlockLink = true;
		}

		if (!useBlockLink) {
			return {
				linkKind: 'heading',
				heading: headingTarget.heading,
				sanitizedHeading: headingTarget.sanitized,
				blockId: null,
				needsBlockId: false,
				blockEndLine: null,
				blockType: undefined,
			};
		}
		return {
			linkKind: 'block',
			heading: headingTarget.heading,
			sanitizedHeading: headingTarget.sanitized,
			blockId: headingTarget.trailingBlockId,
			needsBlockId: headingTarget.trailingBlockId === null,
			blockEndLine: headingTarget.line,
			blockType: 'heading',
		};
	}

	const blockTarget = resolveCursorBlock(app, file, editor);
	if (blockTarget === null) {
		return null;
	}
	return {
		linkKind: 'block',
		heading: '',
		sanitizedHeading: '',
		blockId: blockTarget.existingBlockId,
		needsBlockId: blockTarget.existingBlockId === null,
		blockEndLine: blockTarget.endLine,
		blockType: blockTarget.blockType,
	};
}

function collectExistingBlockIds(
	app: App,
	file: TFile,
	editor: Editor,
): Set<string> {
	const ids = new Set<string>();
	const cache = app.metadataCache.getFileCache(file);
	for (const id of Object.keys(cache?.blocks ?? {})) {
		ids.add(id);
	}
	const lineCount = editor.lineCount();
	for (let line = 0; line < lineCount; line += 1) {
		const blockId = stripTrailingBlockId(
			editor.getLine(line) ?? '',
		).blockId;
		if (blockId) {
			ids.add(blockId);
		}
	}
	return ids;
}

/** 在块尾补写 `^id`（只用 `editor.replaceRange`，可撤销）并提示。 */
export function appendBlockIdToEditor(
	editor: Editor,
	endLine: number,
	blockType: string | undefined,
	blockId: string,
): void {
	const lineText = editor.getLine(endLine) ?? '';
	editor.replaceRange(
		buildBlockIdSuffix(blockId, blockType),
		{ line: endLine, ch: lineText.length },
	);
	new Notice(t('notice.noteLink.blockIdAdded', [blockId]));
}

/** 执行时序固定：绑定校验 → 只读定位 → 重复标题确认 → 未绑定选择 → 补写 ID → 写入任务。 */
export async function runNoteLinkAction(
	source: NoteLinkSource,
	output: NoteLinkOutput,
	context: NoteLinkCommandContext,
): Promise<void> {
	const { app, sourceFile, editor, tasksRootPath, entryTemplateConfig } =
		context;

	const binding = resolveLinkedTask(app, sourceFile, tasksRootPath);
	if (binding.status === 'invalid') {
		new Notice(t('notice.linkedTask.invalidBinding'));
		return;
	}

	const target = await resolveEffectiveLinkTarget(
		app,
		sourceFile,
		editor,
		source,
	);
	if (target === null) {
		return;
	}

	const targetFile = await ensureLinkedTargetFile(
		app,
		sourceFile,
		tasksRootPath,
	);
	if (targetFile === null) {
		return;
	}

	const linktext = app.metadataCache.fileToLinktext(
		sourceFile,
		targetFile.path,
		true,
	);

	let link: string;
	if (target.linkKind === 'block') {
		let blockId = target.blockId;
		if (blockId === null && target.blockEndLine !== null) {
			const existingIds = collectExistingBlockIds(
				app,
				sourceFile,
				editor,
			);
			blockId = generateBlockId(existingIds);
			appendBlockIdToEditor(
				editor,
				target.blockEndLine,
				target.blockType,
				blockId,
			);
		}
		if (blockId === null) {
			return;
		}
		link = buildBlockWikilink(linktext, blockId);
	} else {
		link = buildHeadingWikilink(linktext, target.heading);
	}

	if (output === 'create-task') {
		await runCreateTaskFromLinkedText(app, targetFile, link);
	} else {
		await runInsertEntryTemplateFromLinkedText(
			app,
			targetFile,
			link,
			entryTemplateConfig,
		);
	}
}

/** 命令统一入口：把 4 条命令 ID 映射到 (source, output) 组合。 */
export async function executeNoteLinkCommand(
	commandId: NoteLinkCommandId,
	context: NoteLinkCommandContext,
): Promise<void> {
	switch (commandId) {
		case 'itc-create-task-from-heading-link':
			await runNoteLinkAction('heading', 'create-task', context);
			return;
		case 'itc-insert-entry-template-from-heading-link':
			await runNoteLinkAction('heading', 'insert-entry-template', context);
			return;
		case 'itc-create-task-from-block-link':
			await runNoteLinkAction('block', 'create-task', context);
			return;
		case 'itc-insert-entry-template-from-block-link':
			await runNoteLinkAction(
				'block',
				'insert-entry-template',
				context,
			);
			return;
	}
}
