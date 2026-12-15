/**
 * 任务笔记跨项目移动：纯逻辑 `planTaskNoteMove` + 编排 `moveTaskNoteToProject`
 * （[[Plan-20261205-113955]] §P0/P1）。
 *
 * 项目 = 物理文件夹：只改 frontmatter 不算移动。路径搬迁走
 * `fileManager.renameFile`（让核心维护反向链接），`Project` 走 `vault.process`
 * 原子整块替换成单值。`Subject` / `Plan` 保留；出链默认不勾。
 */

import { Notice, TFile, TFolder, type App } from 'obsidian';

import { t, type TranslationKey } from '../lang/helpter';
import { MoveTaskNoteToProjectModal } from '../ui/moveTaskNoteToProjectModal';
import { QuadrantProjectPickerModal } from '../ui/quadrantProjectPickerModal';
import type { QuadrantProjectOption } from '../views/quadrant/data-loader';
import { listProjectFolders } from './data';
import { rewriteTaskFrontmatter } from './frontmatter-properties';
import { PROJECT_METADATA_FILE_NAME } from './project-metadata';
import { filterHiddenProjectEntries } from './project-sort';
import { upsertListPropertyValues } from './task-creation';
import { isPathInsideRoot, normalizeVaultPath } from './task-path';
import { inferTaskType, type QuadrantTaskType } from './task-type-infer';

export type TaskNoteMoveErrorCode =
	| 'root-missing'
	| 'target-not-found'
	| 'target-hidden'
	| 'target-same'
	| 'name-conflict'
	| 'not-task-note';

export interface PlanTaskNoteMoveInput {
	/** `file.path`。 */
	sourcePath: string;
	/** `file.basename`（不含扩展名）。 */
	basename: string;
	/** `file.extension`，默认 `md`；非 md 由纯函数也挡一道。 */
	extension?: string;
	tasksRootPath: string;
	/** ★ 源文件的物理父文件夹名（项目=文件夹），不用 frontmatter `Project`。 */
	currentProject: string;
	targetProject: string;
	/** 已过滤存档的候选项目名。 */
	projectNames: readonly string[];
	/** `getAbstractFileByPath(目标路径)` 判空结果。 */
	targetExists: boolean;
	/** 存档项目名，用来把 `target-hidden` 与 `target-not-found` 分开。 */
	hiddenProjectNames?: readonly string[];
	/** `app.metadataCache.resolvedLinks`。 */
	resolvedLinks?: Record<string, Record<string, number>>;
	/** 源文件 frontmatter 里的 `Project` 现值（多值提示用）。 */
	previousProjectValues?: readonly string[];
	/** `settings.outcomeRootPath`，成果根；为空表示不识别任何成果出链。 */
	outcomeRootPath: string;
	/** 以候选 `targetPath` 为键的 `getAbstractFileByPath(...) !== null` 预查结果。 */
	outcomeTargetExists?: Record<string, boolean>;
}

/** 命中成果根的出链：算好迁移目标与冲突标记，供编排层搬到目标项目。 */
export interface OutgoingOutcome {
	/** 出链原路径。 */
	path: string;
	/** 父文件夹名（成果类型）；成果直接躺项目根下时为 ''。 */
	outcomeType: string;
	/** `<成果根>/<目标项目>/<原类型及子层级>/<文件名>`；无类型时为 ''。 */
	targetPath: string;
	/** 需确保存在的类型文件夹；无类型时为 ''。 */
	folderPath: string;
	/** 目标路径已有同名文件。 */
	conflict: boolean;
}

export interface TaskNoteMovePlan {
	ok: boolean;
	code?: TaskNoteMoveErrorCode;
	sourcePath: string;
	targetPath: string;
	/** 含 `.md` 的完整文件名。 */
	newFileName: string;
	/** 新文件名是否与原文件名不同。 */
	renamed: boolean;
	taskType: QuadrantTaskType;
	/** 写入 frontmatter 的 `Project` 值：恒为单值 `[targetProject]`。 */
	projectValues: string[];
	previousProjectValues: string[];
	outgoingLinks: string[];
	/** 成果类出链清单（与 `outgoingLinks` 同路径口径）。 */
	outgoingOutcomes: OutgoingOutcome[];
}

const ERROR_NOTICE_KEYS: Record<TaskNoteMoveErrorCode, TranslationKey> = {
	'root-missing': 'moveTaskNoteToProject.notice.rootMissing',
	'not-task-note': 'moveTaskNoteToProject.notice.notTaskNote',
	'target-same': 'moveTaskNoteToProject.notice.alreadyThere',
	'name-conflict': 'moveTaskNoteToProject.notice.nameConflict',
	'target-hidden': 'moveTaskNoteToProject.notice.targetHidden',
	'target-not-found': 'moveTaskNoteToProject.notice.targetNotFound',
};

function stripMarkdownExtension(basename: string): string {
	return basename.replace(/\.md$/i, '');
}

/**
 * 按目标项目重建文件名前缀，**保留原标记文字与原日期段**。
 *
 * 不调 `buildTaskFileName`：它用 `t('task.type.fileName.topic/plan')` 取当前
 * 语言，切语言移动会把 `主题` 换成 `Subject`，而 `inferTaskType` 的
 * `PLAN_MARKERS/TOPIC_MARKERS` 只认那几个固定词（计划 §P0 第 2 条）。
 */
function rebuildTaskFileName(
	basename: string,
	currentProject: string,
	targetProject: string,
	taskType: QuadrantTaskType,
): { name: string; renamed: boolean } {
	if (taskType === 'normal') {
		const name = `${basename}.md`;
		return { name, renamed: false };
	}

	const prefix = `${currentProject.trim()}-`;
	const rest =
		currentProject.trim() && basename.startsWith(prefix)
			? basename.slice(prefix.length)
			: basename;

	let newName: string;
	if (taskType === 'date') {
		newName = `${targetProject}-${rest}.md`;
	} else {
		const segments = rest.split('-');
		const marker = segments[0] ?? '';
		const tail = segments.slice(1).join('-');
		newName = tail
			? `${targetProject}-${marker}-${tail}.md`
			: `${targetProject}-${marker}.md`;
	}

	return { name: newName, renamed: newName !== `${basename}.md` };
}

/**
 * 出链取 `resolvedLinks?.[sourcePath]`，过滤源文件自身 / 非 `.md` /
 * `_project.md`，排序去重（与 `task-links-snapshot.ts` 同口径）。
 */
function collectOutgoingLinks(
	input: PlanTaskNoteMoveInput,
): string[] {
	const links = input.resolvedLinks?.[input.sourcePath];
	if (!links) return [];

	const paths = new Set<string>();
	for (const path of Object.keys(links)) {
		if (path === input.sourcePath) continue;
		if (!path.toLowerCase().endsWith('.md')) continue;
		if (path.split('/').pop() === PROJECT_METADATA_FILE_NAME) continue;
		paths.add(path);
	}
	return [...paths].sort();
}

/**
 * 从出链里挑出落在成果根下的笔记，算好搬移目标（决策 1/2）。
 *
 * 用 `parts.slice(1)` 保留类型下的历史子文件夹层级；文件名原样保留。
 * 纯函数不碰 `app`，冲突只接收 `targetExists` 这张布尔表。
 */
function collectOutgoingOutcomes(
	paths: readonly string[],
	outcomeRootPath: string,
	targetProject: string,
	targetExists: Readonly<Record<string, boolean>>,
): OutgoingOutcome[] {
	const root = normalizeVaultPath(outcomeRootPath);
	if (!root) return [];

	const outcomes: OutgoingOutcome[] = [];
	for (const path of paths) {
		if (!isPathInsideRoot(path, root)) continue;
		const rel = normalizeVaultPath(path).slice(root.length + 1);
		const parts = rel.split('/');
		if (parts.length < 3) {
			// 成果直接躺在项目根下，无类型文件夹：只改属性 + 提示，不物理搬移。
			outcomes.push({
				path,
				outcomeType: '',
				targetPath: '',
				folderPath: '',
				conflict: false,
			});
			continue;
		}
		const targetPath = `${root}/${targetProject}/${parts.slice(1).join('/')}`;
		outcomes.push({
			path,
			outcomeType: parts[1] ?? '',
			targetPath,
			folderPath: `${root}/${targetProject}/${parts.slice(1, -1).join('/')}`,
			conflict: targetExists[targetPath] === true,
		});
	}
	return outcomes;
}

/** 纯逻辑：算好路径 / 新文件名 / 属性补丁 / 出链清单 / 错误码，全程只读。 */
export function planTaskNoteMove(
	input: PlanTaskNoteMoveInput,
): TaskNoteMovePlan {
	const normalizedRoot = normalizeVaultPath(input.tasksRootPath);
	const sourcePath = normalizeVaultPath(input.sourcePath);
	const basename = stripMarkdownExtension(input.basename);
	const targetProject = input.targetProject.trim();
	const currentProject = input.currentProject.trim();
	const previousProjectValues = [...(input.previousProjectValues ?? [])];
	const outgoingLinks = collectOutgoingLinks(input);
	const outgoingOutcomes = collectOutgoingOutcomes(
		outgoingLinks,
		input.outcomeRootPath,
		targetProject,
		input.outcomeTargetExists ?? {},
	);

	const taskType = inferTaskType(basename, currentProject);
	const fileName = rebuildTaskFileName(
		basename,
		currentProject,
		targetProject,
		taskType,
	);
	const targetPath = normalizeVaultPath(
		`${normalizedRoot}/${targetProject}/${fileName.name}`,
	);

	const base: TaskNoteMovePlan = {
		ok: false,
		sourcePath,
		targetPath,
		newFileName: fileName.name,
		renamed: fileName.renamed,
		taskType,
		projectValues: [targetProject],
		previousProjectValues,
		outgoingLinks,
		outgoingOutcomes,
	};

	// 源文件门禁与根配置优先；随后 `target-same` / `name-conflict` 优先于
	// `target-hidden` / `target-not-found`（计划 §P0 第 3 条）。
	if (!normalizedRoot) {
		return { ...base, code: 'root-missing' };
	}
	if (
		!isPathInsideRoot(sourcePath, normalizedRoot) ||
		sourcePath === normalizedRoot ||
		basename.length === 0 ||
		(input.extension ?? 'md').toLowerCase() !== 'md' ||
		`${basename}.md` === PROJECT_METADATA_FILE_NAME
	) {
		return { ...base, code: 'not-task-note' };
	}
	if (targetProject === currentProject) {
		return { ...base, code: 'target-same' };
	}
	if (input.targetExists) {
		return { ...base, code: 'name-conflict' };
	}
	if ((input.hiddenProjectNames ?? []).includes(targetProject)) {
		return { ...base, code: 'target-hidden' };
	}
	if (!input.projectNames.some((name) => name === targetProject)) {
		return { ...base, code: 'target-not-found' };
	}

	return { ...base, ok: true };
}

function readProjectValues(app: App, file: TFile): string[] {
	const raw: unknown =
		app.metadataCache.getFileCache(file)?.frontmatter?.['Project'];
	if (Array.isArray(raw)) {
		return raw.filter((value): value is string => typeof value === 'string');
	}
	return typeof raw === 'string' ? [raw] : [];
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
 * 编排七步：纯逻辑 → 选项目 → 确认 → 先 rename → 改 `Project` → 改出链 → Notice。
 * 不做手动刷新：`main.ts` 的 rename 事件已覆盖列表刷新与状态搬迁。
 */
export async function moveTaskNoteToProject(
	app: App,
	tasksRootPath: string,
	file: TFile,
	hiddenProjectNames: readonly string[] = [],
	outcomeRootPath: string,
): Promise<void> {
	const listing = listProjectFolders(app, tasksRootPath);
	if (listing.status !== 'success') {
		new Notice(t('moveTaskNoteToProject.notice.rootMissing'));
		return;
	}

	const currentProject = file.parent?.name ?? '';
	const visibleProjects = filterHiddenProjectEntries(
		listing.projects,
		hiddenProjectNames,
	);
	const candidates: QuadrantProjectOption[] = visibleProjects
		.filter((project) => project.name !== currentProject)
		.map((project) => ({ name: project.name }));
	if (candidates.length === 0) {
		new Notice(t('moveTaskNoteToProject.notice.noCandidates'));
		return;
	}

	const picked = await new QuadrantProjectPickerModal(
		app,
		candidates,
		t('moveTaskNoteToProject.picker.title'),
		t('moveTaskNoteToProject.picker.placeholder'),
	).pick();
	if (!picked) return;

	const sharedInput: PlanTaskNoteMoveInput = {
		sourcePath: file.path,
		basename: file.basename,
		extension: file.extension,
		tasksRootPath,
		currentProject,
		targetProject: picked.name,
		projectNames: candidates.map((option) => option.name),
		hiddenProjectNames,
		targetExists: false,
		resolvedLinks: app.metadataCache.resolvedLinks,
		previousProjectValues: readProjectValues(app, file),
		outcomeRootPath,
	};

	// 第一遍先拿目标路径判同名；`target-same` 不弹确认、直接 no-op Notice。
	let plan = planTaskNoteMove(sharedInput);
	if (plan.code === 'target-same') {
		new Notice(t('moveTaskNoteToProject.notice.alreadyThere'));
		return;
	}
	// 候选成果的目标路径不依赖任务笔记自身同名判定，先用第一遍 plan 的结果预查冲突，
	// 让两次 plan 的 `conflict` 一致（Research §4.2：纯函数只收布尔表）。
	const outcomeTargetExists: Record<string, boolean> = {};
	for (const outcome of plan.outgoingOutcomes) {
		if (!outcome.targetPath) continue;
		outcomeTargetExists[outcome.targetPath] =
			app.vault.getAbstractFileByPath(outcome.targetPath) !== null;
	}
	plan = planTaskNoteMove({
		...sharedInput,
		targetExists:
			app.vault.getAbstractFileByPath(plan.targetPath) !== null,
		outcomeTargetExists,
	});
	if (plan.code) {
		new Notice(t(ERROR_NOTICE_KEYS[plan.code]));
		return;
	}

	const choice = await new MoveTaskNoteToProjectModal(app, {
		plan,
		targetProject: picked.name,
	}).openAndChoose();
	if (!choice) return;

	try {
		// 用 fileManager（不是 vault.rename）：核心会同步维护指向本笔记的 wikilink。
		await app.fileManager.renameFile(file, plan.targetPath);
	} catch (error) {
		new Notice(t('moveTaskNoteToProject.notice.failed', [errorText(error)]));
		return;
	}

	const movedFile = app.vault.getAbstractFileByPath(plan.targetPath);
	if (!(movedFile instanceof TFile)) {
		new Notice(t('moveTaskNoteToProject.notice.failed', [plan.targetPath]));
		return;
	}

	try {
		await rewriteTaskFrontmatter(app, movedFile, (content) =>
			upsertListPropertyValues(content, 'Project', plan.projectValues),
		);
	} catch (error) {
		new Notice(t('moveTaskNoteToProject.notice.failed', [errorText(error)]));
		return;
	}

	let synced = 0;
	let migrated = 0;
	const failed: string[] = [];
	const skippedNoType: string[] = [];
	for (const path of choice.selectedOutlinks) {
		const outlinkFile = app.vault.getAbstractFileByPath(path);
		if (!(outlinkFile instanceof TFile)) {
			failed.push(path);
			continue;
		}
		try {
			let target: TFile = outlinkFile;
			const outcome = plan.outgoingOutcomes.find((o) => o.path === path);
			if (outcome) {
				// 决策 2：冲突判定先于 mkdir / rename，绝不覆盖目标同名成果。
				if (outcome.conflict) {
					failed.push(path);
					continue;
				}
				if (outcome.outcomeType) {
					const folder = app.vault.getAbstractFileByPath(outcome.folderPath);
					if (!(folder instanceof TFolder)) {
						await app.vault.adapter.mkdir(outcome.folderPath);
					}
					try {
						await app.fileManager.renameFile(outlinkFile, outcome.targetPath);
					} catch {
						failed.push(path);
						continue;
					}
					const movedOutcome = app.vault.getAbstractFileByPath(outcome.targetPath);
					if (!(movedOutcome instanceof TFile)) {
						failed.push(path);
						continue;
					}
					target = movedOutcome;
				} else {
					// 决策 1：成果直接躺项目根下、无类型 → 只改属性 + 提示，不物理搬移。
					skippedNoType.push(path);
				}
			}
			// 先 rename 成功、再改 Project，避免「属性已指向新项目、文件还在旧项目」脏状态。
			await rewriteTaskFrontmatter(app, target, (content) =>
				upsertListPropertyValues(content, 'Project', plan.projectValues),
			);
			if (outcome) migrated += 1;
			else synced += 1;
		} catch {
			failed.push(path);
		}
	}

	// 只要本次勾选含成果，就用带迁移计数的文案；否则沿用原文案与参数个数。
	const selectedOutcomeCount = plan.outgoingOutcomes.filter((o) =>
		choice.selectedOutlinks.includes(o.path),
	).length;
	const noTypeSuffix =
		skippedNoType.length > 0
			? t('moveTaskNoteToProject.notice.outcomeNoTypeSkipped', [
					String(skippedNoType.length),
				])
			: '';
	if (selectedOutcomeCount > 0) {
		if (failed.length > 0) {
			new Notice(
				t('moveTaskNoteToProject.notice.partialWithOutcomes', [
					picked.name,
					String(synced),
					String(migrated),
					String(failed.length),
					failed.join(', '),
					noTypeSuffix,
				]),
			);
		} else {
			new Notice(
				t('moveTaskNoteToProject.notice.successWithOutcomes', [
					picked.name,
					String(synced),
					String(migrated),
					noTypeSuffix,
				]),
			);
		}
	} else if (failed.length > 0) {
		new Notice(
			t('moveTaskNoteToProject.notice.partial', [
				picked.name,
				String(synced),
				String(failed.length),
				failed.join(', '),
			]),
		);
	} else if (synced > 0) {
		new Notice(
			t('moveTaskNoteToProject.notice.successWithSync', [
				picked.name,
				String(synced),
			]),
		);
	} else {
		new Notice(t('moveTaskNoteToProject.notice.success', [picked.name]));
	}
}
