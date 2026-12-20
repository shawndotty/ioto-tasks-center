/**
 * 预览内链接的两条通路（任务链接窗口与项目笔记窗口共享）：
 * 解析 → 面板内换页；外链 → 系统路由。
 */

import { Notice, Platform, parseLinktext, type App } from 'obsidian';

import { t } from '../../lang/helpter';
import type { TaskLinksRoots } from '../../tasks-center/types';
import { isLocalFileUrl } from '../../tasks-center/external-links';
import { isTaskNoteFile } from '../../tasks-center/task-note-menu';
import type { TaskLinksModalOptions } from '../../ui/task-links-modal';
import { toExternalOpenUrl } from '../ioto-task/external-link-url';

export function createPreviewLinkHooks(
	app: App,
	roots: TaskLinksRoots,
): Pick<TaskLinksModalOptions, 'resolvePreviewLink' | 'openExternalLink'> {
	return {
		resolvePreviewLink: (linktext, sourcePath) => {
			// 必须先剥 `#子路径`：整串交给 getFirstLinkpathDest 会返回 null。
			const { path } = parseLinktext(linktext);
			const file = app.metadataCache.getFirstLinkpathDest(path, sourcePath);
			if (!file) {
				return null;
			}

			return {
				path: file.path,
				kind: isTaskNoteFile(file, roots.tasksRootPath) ? 'task' : 'note',
			};
		},
		openExternalLink: (href) => {
			const url = toExternalOpenUrl(href);
			if (isLocalFileUrl(url) && !Platform.isDesktopApp) {
				new Notice(t('taskLinks.external.localFileMobileUnsupported'));
				return;
			}
			window.open(url);
		},
	};
}
