import { Notice, Platform } from 'obsidian';
import type { App } from 'obsidian';
import { t, type TranslationKey } from '../../lang/helpter';
import type { BatchTaskTemplate } from '../../tasks-center/batch-task-template';
import type { TaskEntryTemplate } from '../../tasks-center/task-entry-template';
import {
	MAX_TEMPLATE_IMPORT_BYTES,
	buildBatchTemplateImportPlan,
	buildEntryTemplateImportPlan,
	getTemplateExportFilename,
	parseTemplateImport,
	selectTemplatesForExport,
	serializeTemplateBundle,
	type TemplateBundleKind,
	type TemplateImportParseError,
} from '../../tasks-center/template-transfer';
import type IOTOTasksCenter from '../../main';
import { TemplateExportSelectModal } from '../templateExportSelectModal';
import { TemplateImportPreviewModal } from '../templateImportPreviewModal';
import { resolveAvailableProjectNames } from './helpers';

export interface PickedJsonFile {
	name: string;
	size: number;
	text: string;
}

export type SaveJsonResult =
	| { mode: 'download' }
	| { mode: 'vault'; path: string };

const PARSE_ERROR_KEY: Record<TemplateImportParseError, TranslationKey> = {
	emptyFile: 'notice.templateTransfer.emptyFile',
	tooLarge: 'notice.templateTransfer.fileTooLarge',
	invalidJson: 'notice.templateTransfer.invalidJson',
	invalidRoot: 'notice.templateTransfer.invalidRoot',
	formatMismatch: 'notice.templateTransfer.formatMismatch',
	kindMismatch: 'notice.templateTransfer.kindMismatch',
	unsupportedVersion: 'notice.templateTransfer.unsupportedVersion',
	emptyTemplates: 'notice.templateTransfer.emptyTemplates',
};

function formatError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export function pickJsonFile(): Promise<PickedJsonFile | null> {
	return new Promise((resolve) => {
		const input = activeDocument.createElement('input');
		input.type = 'file';
		input.accept = '.json,application/json';
		input.hidden = true;

		let settled = false;
		function finish(result: PickedJsonFile | null): void {
			if (settled) {
				return;
			}
			settled = true;
			window.removeEventListener('focus', handleWindowFocus);
			input.value = '';
			input.remove();
			resolve(result);
		}

		function handleWindowFocus(): void {
			window.setTimeout(() => {
				if (!input.files || input.files.length === 0) {
					finish(null);
				}
			}, 300);
		}

		input.addEventListener('change', () => {
			const file = input.files?.[0];
			if (!file) {
				finish(null);
				return;
			}
			void file
				.text()
				.then((text) =>
					finish({ name: file.name, size: file.size, text }),
				)
				.catch(() => finish(null));
		});
		window.addEventListener('focus', handleWindowFocus);
		activeDocument.body.appendChild(input);
		input.click();
	});
}

export async function saveJsonToFile(
	app: App,
	filename: string,
	jsonText: string,
): Promise<SaveJsonResult> {
	if (Platform.isMobile) {
		const path =
			await app.fileManager.getAvailablePathForAttachment(filename);
		await app.vault.create(path, jsonText);
		return { mode: 'vault', path };
	}

	const blob = new Blob([jsonText], { type: 'application/json' });
	const url = URL.createObjectURL(blob);
	const anchor = activeDocument.createElement('a');
	anchor.href = url;
	anchor.download = filename;
	anchor.hidden = true;
	activeDocument.body.appendChild(anchor);
	anchor.click();
	anchor.remove();
	URL.revokeObjectURL(url);
	return { mode: 'download' };
}

async function exportTemplateBundle(
	app: App,
	kind: TemplateBundleKind,
	templates: TaskEntryTemplate[] | BatchTaskTemplate[],
): Promise<void> {
	const jsonText = serializeTemplateBundle(kind, templates);
	const filename = getTemplateExportFilename(kind);
	try {
		const result = await saveJsonToFile(app, filename, jsonText);
		if (result.mode === 'vault') {
			new Notice(
				t('notice.templateTransfer.exportSuccessVault', [result.path]),
			);
		} else {
			new Notice(
				t('notice.templateTransfer.exportSuccessDownload', [filename]),
			);
		}
	} catch (error) {
		new Notice(
			t('notice.templateTransfer.exportFailed', [formatError(error)]),
		);
	}
}

export async function exportEntryTemplates(
	app: App,
	plugin: IOTOTasksCenter,
): Promise<void> {
	const templates = plugin.settings.entryTemplateConfig.templates;
	if (templates.length === 0) {
		new Notice(t('notice.templateTransfer.noTemplatesToExport'));
		return;
	}
	const selectedIndices = await new TemplateExportSelectModal(
		app,
		'entry',
		templates.map((template) => ({
			name: template.name,
			projects: [...template.projects],
		})),
	).openAndSelect();
	if (selectedIndices === null) {
		return;
	}
	const selected = selectTemplatesForExport(
		plugin.settings.entryTemplateConfig.templates,
		selectedIndices,
	);
	if (selected.length === 0) {
		new Notice(t('notice.templateTransfer.noTemplatesToExport'));
		return;
	}
	await exportTemplateBundle(app, 'entry', selected);
}

export async function exportBatchTemplates(
	app: App,
	plugin: IOTOTasksCenter,
): Promise<void> {
	const templates = plugin.settings.batchTemplateConfig.templates;
	if (templates.length === 0) {
		new Notice(t('notice.templateTransfer.noTemplatesToExport'));
		return;
	}
	const selectedIndices = await new TemplateExportSelectModal(
		app,
		'batch',
		templates.map((template) => ({
			name: template.name,
			projects: [...template.projects],
		})),
	).openAndSelect();
	if (selectedIndices === null) {
		return;
	}
	const selected = selectTemplatesForExport(
		plugin.settings.batchTemplateConfig.templates,
		selectedIndices,
	);
	if (selected.length === 0) {
		new Notice(t('notice.templateTransfer.noTemplatesToExport'));
		return;
	}
	await exportTemplateBundle(app, 'batch', selected);
}

async function pickAndParseTemplateFile(
	kind: TemplateBundleKind,
): Promise<unknown[] | null> {
	const file = await pickJsonFile();
	if (!file) {
		return null;
	}
	if (file.size > MAX_TEMPLATE_IMPORT_BYTES) {
		new Notice(t('notice.templateTransfer.fileTooLarge'));
		return null;
	}
	const parsed = parseTemplateImport(kind, file.text);
	if (!parsed.ok) {
		new Notice(t(PARSE_ERROR_KEY[parsed.error]));
		return null;
	}
	return parsed.rawTemplates;
}

interface ImportPlanSummary {
	added: number;
	skippedDuplicates: number;
	renamed: unknown[];
	invalid: unknown[];
	missingProjects: string[];
}

function showImportResult(plan: ImportPlanSummary): void {
	new Notice(
		t('notice.templateTransfer.importSummary', [
			String(plan.added),
			String(plan.skippedDuplicates),
			String(plan.renamed.length),
			String(plan.invalid.length),
		]),
	);
	if (plan.missingProjects.length > 0) {
		new Notice(
			t('notice.templateTransfer.missingProjects', [
				plan.missingProjects.join(', '),
			]),
		);
	}
}

export async function importEntryTemplates(
	app: App,
	plugin: IOTOTasksCenter,
	rerender: () => void,
): Promise<void> {
	const rawTemplates = await pickAndParseTemplateFile('entry');
	if (!rawTemplates) {
		return;
	}

	const config = plugin.settings.entryTemplateConfig;
	const result = buildEntryTemplateImportPlan(
		rawTemplates,
		config.templates,
		{
			availableProjects: resolveAvailableProjectNames(
				app,
				plugin.settings.tasksRootPath,
			),
			duplicateSuffix: t('settings.entryTemplates.duplicateSuffix'),
		},
	);
	if (!result.ok) {
		new Notice(
			t('notice.templateTransfer.noValidTemplates', [
				String(result.skippedDuplicates),
				String(result.invalid.length),
			]),
		);
		return;
	}

	const plan = result.plan;
	const confirmed = await new TemplateImportPreviewModal(
		app,
		'entry',
		plan,
	).openAndConfirm();
	if (!confirmed) {
		return;
	}

	try {
		await plugin.updateEntryTemplateConfig({
			enabled: config.enabled,
			templates: plan.templates,
		});
	} catch (error) {
		new Notice(
			t('notice.templateTransfer.importFailed', [formatError(error)]),
		);
		return;
	}
	rerender();
	showImportResult(plan);
}

export async function importBatchTemplates(
	app: App,
	plugin: IOTOTasksCenter,
	rerender: () => void,
): Promise<void> {
	const rawTemplates = await pickAndParseTemplateFile('batch');
	if (!rawTemplates) {
		return;
	}

	const config = plugin.settings.batchTemplateConfig;
	const result = buildBatchTemplateImportPlan(
		rawTemplates,
		config.templates,
		{
			availableProjects: resolveAvailableProjectNames(
				app,
				plugin.settings.tasksRootPath,
			),
			duplicateSuffix: t('settings.batchTemplates.duplicateSuffix'),
		},
	);
	if (!result.ok) {
		new Notice(
			t('notice.templateTransfer.noValidTemplates', [
				String(result.skippedDuplicates),
				String(result.invalid.length),
			]),
		);
		return;
	}

	const plan = result.plan;
	const confirmed = await new TemplateImportPreviewModal(
		app,
		'batch',
		plan,
	).openAndConfirm();
	if (!confirmed) {
		return;
	}

	try {
		await plugin.updateBatchTemplateConfig({
			enabled: config.enabled,
			templates: plan.templates,
		});
	} catch (error) {
		new Notice(
			t('notice.templateTransfer.importFailed', [formatError(error)]),
		);
		return;
	}
	rerender();
	showImportResult(plan);
}
