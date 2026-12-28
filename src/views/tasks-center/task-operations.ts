import { Menu, Notice, TFile } from 'obsidian';
import type { IOTOTasksCenterView } from '../iotoTasksCenterView';
import { getTaskCreationOptions } from './helpers';
import {
    createTaskFile,
    upsertListProperty,
} from '../../tasks-center/task-creation';
import { createProjectWithCategory } from '../../tasks-center/project-creation';
import { trashTaskFile } from '../../tasks-center/task-deletion';
import {
    setTaskFilePriority,
    clearTaskFilePriority,
    type TaskPriorityValue,
} from '../../tasks-center/task-priority';
import {
    setTaskFileStarred,
    clearTaskFileStarred,
} from '../../tasks-center/task-starred';
import {
    assignUpTaskToFile,
    buildUpTaskWikilink,
} from '../../tasks-center/up-task-assignment';
import {
    removeScalarProperty,
    rewriteTaskFrontmatter,
    upsertScalarProperty,
} from '../../tasks-center/frontmatter-properties';
import {
    applyAffix,
    buildBatchTaskTitleForUpTask,
    parseBatchList,
    resolveTaskTypeForLevel,
    type BatchTaskItem,
    type BatchTaskTemplate,
} from '../../tasks-center/batch-task-template';
import { collectTaskNameSuggestions } from '../../tasks-center/task-name-completion';
import type { TaskCreationType } from '../../tasks-center/task-template-config';
import type { TaskFileEntry } from '../../tasks-center/types';
import { resolveCurrentTaskContext } from '../../tasks-center/selected-text-subtask';
import { TaskCreationModal } from '../../ui/taskCreationModal';
import { ConfirmModal } from '../../ui/confirmModal';
import {
    BatchCreateConfirmModal,
    BatchNameAffixModal,
    BatchTemplateSelectModal,
} from '../../ui/batchTaskModals';
import { CreateProjectModal } from '../../ui/createProjectModal';
import { collectCategoryOptions } from '../project-center-types';
import { applyCreatedTaskFileSettings } from './created-task-settings';
import { t, type TranslationKey } from '../../lang/helpter';

// Function 1
export async function triggerBatchCreateFromTemplate(view: IOTOTasksCenterView): Promise<void> {
    const projectName = view.selectedProject;
    if (
        !projectName ||
        !view.projects.some((project) => project.name === projectName)
    ) {
        new Notice(t('view.notice.currentProjectUnavailable'));
        return;
    }

    const batchConfig = view.getBatchTemplateConfig();
    if (!batchConfig.enabled) {
        new Notice(t('notice.batchCreate.disabled'));
        return;
    }
    if (batchConfig.templates.length === 0) {
        new Notice(t('notice.batchCreate.noTemplates'));
        return;
    }

    const template = await new BatchTemplateSelectModal(
        view.app,
        batchConfig.templates,
        projectName,
    ).openAndGetValue();
    if (!template) {
        return;
    }

    const nameAffix = await new BatchNameAffixModal(
        view.app,
    ).openAndGetValue();
    if (nameAffix === null) {
        return;
    }

    const items = parseBatchList(template.listContent);
    if (items.length === 0) {
        new Notice(t('notice.batchCreate.emptyContent'));
        return;
    }

    const confirmed = await new BatchCreateConfirmModal(view.app, {
        templateName: template.name,
        prefix: nameAffix.prefix,
        suffix: nameAffix.suffix,
        projectName,
        items,
        levelTaskTypes: template.levelTaskTypes,
    }).openAndConfirm();
    if (!confirmed) {
        return;
    }

    await executeBatchCreate(
        view,
        template,
        nameAffix.prefix,
        nameAffix.suffix,
        items,
    );
}

// Function 2
export async function executeBatchCreate(
    view: IOTOTasksCenterView,
    template: BatchTaskTemplate,
    prefix: string,
    suffix: string,
    items: BatchTaskItem[],
): Promise<void> {
    const projectName = view.selectedProject;
    if (!projectName) {
        return;
    }

    view.isCreatingTask = true;
    view.render();

    let successCount = 0;
    let failureCount = 0;
    let firstCreatedFile: TFile | null = null;
    let firstCursorOffset: number | null = null;

    try {
        const previewLeaf = view.ensurePreviewLeaf();
        const createdFiles: Array<{ file: TFile; item: BatchTaskItem }> =
            [];

        for (const item of items) {
            const fullName = applyAffix(item.name, prefix, suffix);
            const taskType = resolveTaskTypeForLevel(
                template.levelTaskTypes,
                item.level,
            );
            try {
                const result = await createTaskFile({
                    app: view.app,
                    tasksRootPath: view.getTasksRootPath(),
                    projectName,
                    type: taskType,
                    customName: fullName,
                    templateConfig: view.getTaskTemplateConfig(taskType),
                    dateTaskDateFormat: view.getDateTaskDateFormat(),
                    targetLeaf: previewLeaf,
                    sourceLeaf: view.leaf,
                });
                createdFiles.push({ file: result.file, item });
                if (!firstCreatedFile) {
                    firstCreatedFile = result.file;
                    firstCursorOffset = result.cursorOffset;
                }
                successCount += 1;
            } catch (error) {
                failureCount += 1;
                const message =
                    error instanceof Error
                        ? error.message
                        : t('notice.batchCreate.failed', [item.name]);
                new Notice(message);
            }
        }

        // 建立父子关系（依赖已创建文件，串行执行）
        for (const { file, item } of createdFiles) {
            if (item.parentIndex === null) {
                continue;
            }
            const parentEntry = createdFiles[item.parentIndex];
            if (!parentEntry) {
                continue;
            }
            const parentFullName = applyAffix(
                parentEntry.item.name,
                prefix,
                suffix,
            );
            const parentTaskType = resolveTaskTypeForLevel(
                template.levelTaskTypes,
                parentEntry.item.level,
            );
            const parentTitle = buildBatchTaskTitleForUpTask(
                projectName,
                parentTaskType,
                parentFullName,
            );
            try {
                await assignUpTaskToFile(view.app, file, parentTitle);
            } catch {
                new Notice(
                    t('notice.batchCreate.parentAssignFailed', [
                        file.basename,
                    ]),
                );
            }
        }

        view.previewLeaf = previewLeaf;
        await view.refreshFromVaultChange();

        if (firstCreatedFile) {
            await view.openFileInPreview(firstCreatedFile, {
                cursorOffset: firstCursorOffset,
                force: true,
            });
        }

        if (failureCount === 0) {
            new Notice(
                t('notice.batchCreate.success', [String(successCount)]),
            );
        } else {
            new Notice(
                t('notice.batchCreate.partialFail', [
                    String(successCount),
                    String(failureCount),
                ]),
            );
        }
    } catch (error) {
        const message =
            error instanceof Error
                ? error.message
                : t('notice.batchCreate.failed', [
                        error instanceof Error ? error.message : '',
                    ]);
        new Notice(message);
    } finally {
        view.isCreatingTask = false;
        view.render();
    }
}

// Function 3
export function canCreateTask(view: IOTOTasksCenterView): boolean {
    return Boolean(
        view.selectedProject &&
        !view.isProjectsLoading &&
        !view.isTasksLoading &&
        !view.isCreatingTask &&
        view.projects.some(
            (project) => project.name === view.selectedProject,
        ),
    );
}

// Function 4
export function getAddTaskButtonLabel(view: IOTOTasksCenterView): string {
    if (view.isCreatingTask) {
        return t('view.tasksPane.addTaskCreating');
    }

    if (!view.selectedProject) {
        return t('view.tasksPane.addTaskSelectProject');
    }

    if (view.isProjectsLoading || view.isTasksLoading) {
        return t('view.tasksPane.addTaskLoading');
    }

    return t('view.tasksPane.addTaskReady', [view.selectedProject]);
}

// Function 4b
export function getAddTaskButtonTooltip(view: IOTOTasksCenterView): string {
    const label = getAddTaskButtonLabel(view);
    const batchConfig = view.getBatchTemplateConfig();
    const canBatchCreate =
        batchConfig.enabled && batchConfig.templates.length > 0;
    if (!canBatchCreate) {
        return label;
    }
    return label + t('view.tasksPane.addTaskBatchHint');
}

// Function 5
export function canCreateProject(view: IOTOTasksCenterView): boolean {
    return (
        !view.isProjectsLoading &&
        !view.isCreatingProject &&
        view.projectResult.status !== 'root-missing'
    );
}

// Function 6
export function getAddProjectButtonLabel(view: IOTOTasksCenterView): string {
    const tasksRootPath = view.getTasksRootPath();
    if (view.isCreatingProject) {
        return t('view.projectsPane.addProjectCreating');
    }

    if (view.isProjectsLoading) {
        return t('view.projectsPane.addProjectLoading');
    }

    if (view.projectResult.status === 'root-missing') {
        return t('view.projectsPane.addProjectRootMissing', [
            tasksRootPath,
        ]);
    }

    return t('view.projectsPane.addProjectReady', [tasksRootPath]);
}

// Function 7
export async function handleCreateProject(view: IOTOTasksCenterView): Promise<void> {
    if (!canCreateProject(view)) {
        return;
    }

    const result = await new CreateProjectModal(
        view.app,
        t('modal.newProject.title'),
        {
            descriptionText: t('modal.newProject.desc'),
            confirmButtonText: t('modal.create'),
            categoryOptions: collectCategoryOptions(
                view.getProjectCategoryOptions(),
                [...view.projectCategoryByName.values()],
            ),
        },
    ).openAndGetValue();
    if (!result) {
        return;
    }

    view.isCreatingProject = true;
    view.render();

    try {
        const created = await createProjectWithCategory(
            view.app,
            view.getTasksRootPath(),
            result.name,
            result.category,
            (category) => view.addProjectCategoryOption(category),
        );
        if (!created.created) {
            new Notice(t('view.notice.projectAlreadyExists'));
        }
        await view.loadProjects(created.name);
    } catch (error) {
        const message =
            error instanceof Error
                ? error.message
                : t('view.notice.createProjectFailed');
        new Notice(message);
    } finally {
        view.isCreatingProject = false;
        view.render();
    }
}

// Function 8
export async function showTaskCreationMenu(
    view: IOTOTasksCenterView,
    event: MouseEvent,
    options?: { shiftKey?: boolean },
): Promise<void> {
    // Shift 分支必须排在 canCreateTask 早退之前：批量创建的门禁（项目缺失 /
    // 未启用 / 无模板）由 triggerBatchCreateFromTemplate 自己一套针对性
    // Notice 兜底，与命令入口、项目右键菜单入口同口径。
    if (options?.shiftKey) {
        void triggerBatchCreateFromTemplate(view);
        return;
    }

    if (!canCreateTask(view)) {
        return;
    }

    const enabledTypes = view.getEnabledTaskCreationTypes();
    const normalizedEnabledTypes =
        enabledTypes.length > 0
            ? enabledTypes
            : getTaskCreationOptions().map((option) => option.key);
    if (normalizedEnabledTypes.length === 1) {
        const onlyType = normalizedEnabledTypes[0];
        if (!onlyType) {
            return;
        }
        void handleCreateTask(view, onlyType);
        return;
    }

    const menu = new Menu();
    const menuOptions = getTaskCreationOptions().filter((option) =>
        normalizedEnabledTypes.includes(option.key),
    );
    const resolvedMenuOptions =
        menuOptions.length > 0 ? menuOptions : getTaskCreationOptions();
    for (const option of resolvedMenuOptions) {
        menu.addItem((item) =>
            item.setTitle(option.label).onClick(() => {
                void handleCreateTask(view, option.key);
            }),
        );
    }

    // 可发现性补充：判据与项目右键菜单（menus.ts）完全一致，复用已有文案 key。
    // 此处上下文即已选中项目，无需再 selectProject。
    const batchConfig = view.getBatchTemplateConfig();
    const canBatchCreate =
        batchConfig.enabled && batchConfig.templates.length > 0;
    if (canBatchCreate) {
        menu.addSeparator();
        menu.addItem((item) =>
            item
                .setTitle(t('view.projectMenu.batchCreateTasks'))
                .onClick(() => {
                    void triggerBatchCreateFromTemplate(view);
                }),
        );
    }

    menu.showAtMouseEvent(event);
}

// Function 9
export async function handleCreateTask(view: IOTOTasksCenterView, type: TaskCreationType): Promise<void> {
    const projectName = view.selectedProject;
    if (
        !projectName ||
        !view.projects.some((project) => project.name === projectName)
    ) {
        new Notice(t('view.notice.currentProjectUnavailable'));
        return;
    }

    let customName: string | undefined;
    let createdPriority: TaskPriorityValue | null = null;
    let createdStarred = false;
    if (type !== 'date') {
        const taskTypeTexts =
            type === 'plan'
                ? {
                        title: t('modal.newPlanTask.title'),
                        label: t('modal.newPlanTask.placeholder'),
                    }
                : type === 'topic'
                    ? {
                            title: t('modal.newTopicTask.title'),
                            label: t('modal.newTopicTask.placeholder'),
                        }
                    : {
                            title: t('modal.newNormalTask.title'),
                            label: t('modal.newNormalTask.placeholder'),
                        };
        const modalResult = await new TaskCreationModal(
            view.app,
            taskTypeTexts.title,
            taskTypeTexts.label,
            {
                descriptionText: t('modal.newTask.desc'),
                confirmButtonText: t('modal.create'),
                initialStarred: view.activeTaskFilterTab === 'core',
                suggestions: collectTaskNameSuggestions(
                    view.app,
                    view.getTasksRootPath(),
                    type,
                    projectName,
                ),
            },
        ).openAndGetValue();
        if (!modalResult) {
            return;
        }
        customName = modalResult.name ?? undefined;
        createdPriority = modalResult.priority;
        createdStarred = modalResult.starred;
    }

    view.isCreatingTask = true;
    view.render();

    try {
        const previewLeaf = view.ensurePreviewLeaf();
        const result = await createTaskFile({
            app: view.app,
            tasksRootPath: view.getTasksRootPath(),
            projectName,
            type,
            customName,
            templateConfig: view.getTaskTemplateConfig(type),
            dateTaskDateFormat: view.getDateTaskDateFormat(),
            targetLeaf: previewLeaf,
            sourceLeaf: view.leaf,
        });
        if (type !== 'date' && result.created) {
            await applyCreatedTaskSettings(view, result.file, {
                priority: createdPriority,
                starred: createdStarred,
            });
        }
        view.previewLeaf = previewLeaf;
        view.lastOpenedTaskByProject.set(projectName, result.file.path);
        await view.refreshFromVaultChange();
        await view.openFileInPreview(result.file, {
            cursorOffset: result.cursorOffset,
            force: true,
        });
    } catch (error) {
        const message =
            error instanceof Error
                ? error.message
                : t('view.notice.createTaskFailed');
        new Notice(message);
    } finally {
        view.isCreatingTask = false;
        view.render();
    }
}

// Function 10
export async function handleCreateSubtask(
    view: IOTOTasksCenterView,
    parentTask: TaskFileEntry,
    type: TaskCreationType,
): Promise<void> {
    const parentFile = view.app.vault.getAbstractFileByPath(
        parentTask.path,
    );
    if (!(parentFile instanceof TFile)) {
        new Notice(t('view.notice.taskFileUnavailable'));
        return;
    }

    const currentTaskContext = resolveCurrentTaskContext(
        parentFile,
        view.getTasksRootPath(),
    );

    let customName: string | undefined;
    let createdPriority: TaskPriorityValue | null = null;
    let createdStarred = false;
    if (type !== 'date') {
        const taskTypeTexts =
            type === 'plan'
                ? {
                        title: t('modal.newPlanSubtask.title'),
                        label: t('modal.newPlanSubtask.placeholder'),
                    }
                : type === 'topic'
                    ? {
                            title: t('modal.newTopicSubtask.title'),
                            label: t('modal.newTopicSubtask.placeholder'),
                        }
                    : {
                            title: t('modal.newNormalSubtask.title'),
                            label: t('modal.newNormalSubtask.placeholder'),
                        };
        const modalResult = await new TaskCreationModal(
            view.app,
            taskTypeTexts.title,
            taskTypeTexts.label,
            {
                descriptionText: t('modal.newSubtask.desc'),
                confirmButtonText: t('modal.create'),
                initialStarred: view.activeTaskFilterTab === 'core',
                suggestions: collectTaskNameSuggestions(
                    view.app,
                    view.getTasksRootPath(),
                    type,
                    currentTaskContext.projectName,
                ),
            },
        ).openAndGetValue();
        if (!modalResult) {
            return;
        }
        customName = modalResult.name ?? undefined;
        createdPriority = modalResult.priority;
        createdStarred = modalResult.starred;
    }

    view.isCreatingTask = true;
    view.deferVaultRefreshForSubtaskCreation = true;
    view.render();

    try {
        const previewLeaf = view.ensurePreviewLeaf();
        const result = await createTaskFile({
            app: view.app,
            tasksRootPath: view.getTasksRootPath(),
            projectName: currentTaskContext.projectName,
            type,
            customName,
            targetDirectoryPath: currentTaskContext.currentDirectoryPath,
            templateConfig: view.getTaskTemplateConfig(type),
            dateTaskDateFormat: view.getDateTaskDateFormat(),
            targetLeaf: previewLeaf,
            sourceLeaf: view.leaf,
        });
        if (type !== 'date' && result.created) {
            // 关键修复（方案 §6.3）：把 Starred / Priority / UpTask 三步写入
            // 收敛到一次原子的 vault.process，消除多次读写之间的竞态窗口，
            // 避免偶发丢失 UpTask 或 Starred 属性。
            await applyCreatedSubtaskProperties(view, result.file, {
                priority: createdPriority,
                starred: createdStarred,
                parentTaskTitle: currentTaskContext.parentTaskTitle,
            });
        } else {
            await rewriteTaskFrontmatter(view.app, result.file, (content) =>
                upsertListProperty(
                    content,
                    'UpTask',
                    buildUpTaskWikilink(currentTaskContext.parentTaskTitle),
                ),
            );
        }
        view.previewLeaf = previewLeaf;
        view.lastOpenedTaskByProject.set(
            currentTaskContext.projectName,
            result.file.path,
        );
        view.deferVaultRefreshForSubtaskCreation = false;
        view.clearDeferredVaultRefreshState();
        await view.refreshFromVaultChange();
        await view.openFileInPreview(result.file, {
            cursorOffset: result.cursorOffset,
            force: true,
        });
    } catch (error) {
        const message =
            error instanceof Error
                ? error.message
                : t('view.notice.createSubtaskFailed');
        new Notice(message);
    } finally {
        view.deferVaultRefreshForSubtaskCreation = false;
        if (view.pendingVaultRefresh) {
            view.clearDeferredVaultRefreshState();
            await view.refreshFromVaultChange();
        }
        view.isCreatingTask = false;
        view.render();
    }
}

// Function 11
export async function applyCreatedTaskSettings(
    view: IOTOTasksCenterView,
    file: TFile,
    settings: { priority: TaskPriorityValue | null; starred: boolean },
): Promise<void> {
    return applyCreatedTaskFileSettings(view.app, file, settings);
}

async function applyCreatedSubtaskProperties(
    view: IOTOTasksCenterView,
    file: TFile,
    settings: {
        priority: TaskPriorityValue | null;
        starred: boolean;
        parentTaskTitle: string;
    },
): Promise<void> {
    try {
        await rewriteTaskFrontmatter(view.app, file, (content) => {
            let next = content;
            next = settings.starred
                ? upsertScalarProperty(next, 'Starred', 'true')
                : removeScalarProperty(next, 'Starred');
            next =
                settings.priority === null
                    ? removeScalarProperty(next, 'Priority')
                    : upsertScalarProperty(
                            next,
                            'Priority',
                            `${settings.priority}`,
                        );
            next = upsertListProperty(
                next,
                'UpTask',
                buildUpTaskWikilink(settings.parentTaskTitle),
            );
            return next;
        });
    } catch (error) {
        const message =
            error instanceof Error
                ? error.message
                : t('view.notice.createSubtaskFailed');
        new Notice(message);
    }
}

async function updateTaskProperty(
    view: IOTOTasksCenterView,
    task: TaskFileEntry,
    action: (app: IOTOTasksCenterView['app'], file: TFile) => Promise<unknown>,
    errorNoticeKey: TranslationKey,
): Promise<void> {
    const file = view.app.vault.getAbstractFileByPath(task.path);
    if (!(file instanceof TFile)) {
        new Notice(t('view.notice.taskFileUnavailable'));
        return;
    }

    try {
        await action(view.app, file);
        await refreshCurrentProjectTasks(view);
    } catch (error) {
        const message =
            error instanceof Error ? error.message : t(errorNoticeKey);
        new Notice(message);
    }
}

// Function 12
export async function updateTaskPriority(
    view: IOTOTasksCenterView,
    task: TaskFileEntry,
    priority: TaskPriorityValue,
): Promise<void> {
    await updateTaskProperty(
        view,
        task,
        (app, file) => setTaskFilePriority(app, file, priority),
        'view.notice.updateTaskPriorityFailed',
    );
}

// Function 13
export async function clearTaskPriority(
    view: IOTOTasksCenterView,
    task: TaskFileEntry,
): Promise<void> {
    await updateTaskProperty(
        view,
        task,
        (app, file) => clearTaskFilePriority(app, file),
        'view.notice.clearTaskPriorityFailed',
    );
}

// Function 14
export async function updateTaskStarred(
    view: IOTOTasksCenterView,
    task: TaskFileEntry,
): Promise<void> {
    await updateTaskProperty(
        view,
        task,
        (app, file) => setTaskFileStarred(app, file),
        'view.notice.updateTaskCoreFailed',
    );
}

// Function 15
export async function clearTaskStarred(
    view: IOTOTasksCenterView,
    task: TaskFileEntry,
): Promise<void> {
    await updateTaskProperty(
        view,
        task,
        (app, file) => clearTaskFileStarred(app, file),
        'view.notice.clearTaskCoreFailed',
    );
}

// Function 16
export async function confirmAndDeleteTask(
    view: IOTOTasksCenterView,
    task: TaskFileEntry,
): Promise<void> {
    const file = view.app.vault.getAbstractFileByPath(task.path);
    if (!(file instanceof TFile)) {
        new Notice(t('view.notice.taskFileUnavailable'));
        return;
    }

    const confirmed = await new ConfirmModal(
        view.app,
        t('modal.deleteTask.title'),
        {
            descriptionText: t('modal.deleteTask.desc', [
                view.getTaskDisplayTitle(task),
            ]),
            confirmButtonText: t('modal.deleteTask.confirm'),
            cancelButtonText: t('modal.cancel'),
        },
    ).openAndConfirm();
    if (!confirmed) {
        return;
    }

    try {
        await trashTaskFile(view.app, file);
        await view.refreshFromVaultChange();
    } catch (error) {
        const message =
            error instanceof Error
                ? error.message
                : t('view.notice.deleteTaskFailed');
        new Notice(message);
    }
}

// Function 17
export async function renameTask(
    view: IOTOTasksCenterView,
    task: TaskFileEntry,
): Promise<void> {
    const file = view.app.vault.getAbstractFileByPath(task.path);
    if (!(file instanceof TFile)) {
        new Notice(t('view.notice.taskFileUnavailable'));
        return;
    }

    // 直接唤起核心重命名弹窗（与文件浏览器同款）：
    // 后续链接更新与列表刷新由核心 / vault rename 事件接管，此处不额外接线。
    view.app.fileManager.promptForFileRename(file);
}

// Function 18
export async function refreshCurrentProjectTasks(view: IOTOTasksCenterView): Promise<void> {
    if (!view.selectedProject) {
        return;
    }

    view.isTasksLoading = true;
    view.render();
    await view.loadTasks(view.selectedProject);
}
