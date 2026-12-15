import { normalizePath, Notice, TFile, type App } from 'obsidian';
import { t } from '../../lang/helpter';
import { getTaskTemplatePathCandidates } from '../../tasks-center/task-template-config';

export function resolveTaskTemplateFile(
	app: App,
	templatePath: string,
): TFile | null {
	for (const candidate of getTaskTemplatePathCandidates(templatePath)) {
		const abstractFile = app.vault.getAbstractFileByPath(
			normalizePath(candidate),
		);
		if (abstractFile instanceof TFile) {
			return abstractFile;
		}
	}
	return null;
}

export function closeSettingsModal(app: App): void {
	const internalApp = app as App & { setting?: { close?: () => void } };
	try {
		if (typeof internalApp.setting?.close === 'function') {
			internalApp.setting.close();
			return;
		}
	} catch {
		// Fall through to the command-based fallback below.
	}
	try {
		const commands = (
			app as unknown as {
				commands?: {
					executeCommandById?: (commandId: string) => unknown;
				};
			}
		).commands;
		void commands?.executeCommandById?.('app:close-settings');
	} catch {
		// Closing the settings modal is best-effort and must not block opening.
	}
}

export async function openTaskTemplateFile(
	app: App,
	templatePath: string,
): Promise<void> {
	const file = resolveTaskTemplateFile(app, templatePath);
	if (!file) {
		new Notice(t('settings.taskTemplate.fileMissing', [templatePath]));
		return;
	}

	closeSettingsModal(app);
	try {
		const leaf = app.workspace.getLeaf(true);
		await leaf.openFile(file, {
			active: true,
			state: { mode: 'preview' },
		});
	} catch {
		new Notice(t('settings.taskTemplate.openFailed', [templatePath]));
	}
}
