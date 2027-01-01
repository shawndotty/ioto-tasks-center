# IOTO Tasks Center User Guide

Simplified Chinese: [USER_GUIDE.zh-CN.md](USER_GUIDE.zh-CN.md)

Back to overview: [README.md](../README.md)

IOTO Tasks Center is an Obsidian community plugin for managing Markdown task files by project. It provides a dedicated **Tasks center** for day-to-day task execution and a **Project center** for project-level metadata management, while keeping your tasks as plain Markdown notes inside your vault.

## Version

- Latest version: `2.1.1`
- Release date: `2026-06-15`
- Minimum Obsidian version: `1.1.0`
- Platform support: desktop and mobile (`isDesktopOnly: false`)
- Repository: [shawndotty/ioto-tasks-center](https://github.com/shawndotty/ioto-tasks-center)
- Releases: [GitHub Releases](https://github.com/shawndotty/ioto-tasks-center/releases)

## Overview

The plugin treats:

- the first-level folders under your configured **tasks root** as **projects**
- the first-level Markdown files inside each project folder as **task files**

Default tasks root path: `3-任务`

This design lets you keep using normal Markdown notes, wikilinks, templates, and frontmatter, while adding a focused management UI for:

- project navigation
- task creation
- hierarchy management with `UpTask`
- priority and core-task metadata
- status summaries from checklist items
- search, filtering, sorting, grouping, and popover-based navigation

## What's New in 2.1.1

Version `2.1.1` focuses on task-list workflow improvements:

- Adds native submenu behavior for creating subtasks from the task context menu
- Makes the **Core tasks** tab the first and default task filter
- Adds hover popovers for incomplete checklist items on `To do` and `In progress` status badges
- Lets you choose priority and whether a new task is a core task directly in the creation modal
- Adds optional subtask-count badges in the task list
- Adds configurable badge background mode: **Multicolor** or **Monochrome**

## Core Features

### Tasks center

- Project list with counts for incomplete tasks
- Compact and regular layouts depending on available width
- Task list with filter tabs, search, sorting, and grouping
- Persistent task preview pane on the right
- Scroll-state preservation during refreshes and common operations

### Project center

- Dedicated project table view
- Search, refresh, and create-project actions
- Editable project category, start date, due date, and archive state
- Sorting by project columns
- Archive state synced with hidden-project behavior in the tasks view

### Task creation

- Supports four task types:
  - normal
  - date
  - topic
  - plan
- Per-task-type template configuration
- Template sources:
  - template file
  - inline template content
- Date-task filename format is configurable
- Non-date task creation modal supports:
  - task name
  - priority
  - core-task toggle

### Task hierarchy and subtasks

- Drag a task onto another task to set `UpTask`
- Drag to the **remove parent task** zone to clear `UpTask`
- Nested visual hierarchy with collapse and expand
- Create subtasks from the task context menu
- Convert selected text in the editor into a new subtask note
- Optional subtask-count badge with hover popover listing direct subtasks

### Task metadata and status

- Priority metadata stored in frontmatter and usable for sorting/grouping
- Core-task marking with a star badge
- Task status derived from checklist items in the note
- Status badges for:
  - To do
  - In progress
  - Done
  - No tasks
- Hover popover for incomplete checklist items on active-status tasks
- Click a checklist item in the popover to open the source note and select that checklist line
- When the view is narrower than 480px (mobile or a very narrow pane), task rows only show the task name, indent, and subtask expand toggle; count, outlink, status, priority, and core badges are hidden

### Outlink insights

- Optional badge counts for outlinks into:
  - input notes root
  - output notes root
  - outcome notes root
- Hover popover listing matched linked notes
- Click to open linked notes in the preview pane
- `Cmd`/`Ctrl` hover support for native Obsidian preview on outlink items

### Search, filters, and organization

- Filter tabs:
  - Core tasks
  - Today
  - Incomplete
  - Completed
  - All
- Custom filter tabs:
  - Manage them in **Settings → Task list → Task list filter tabs**: create, edit, rename, reorder (move up / move down), toggle visibility, or delete (with confirmation; never edits task notes).
  - Built-in and custom tabs share one visibility budget: at least one tab in total must stay visible (if only one custom tab remains visible, its toggle is disabled). Custom tabs always appear after the 5 built-in tabs in your custom order.
  - Scope and stacking: a custom tab filters only the tasks of the **currently selected project**, and then combines with the search box and time filter.
  - Fields and operators:
    - **Title**: task file name (without `.md`), supports contains / does not contain / equals / does not equal, plus case sensitivity.
    - **Body text (without properties)**: only the Markdown body after stripping the top YAML frontmatter block; supports contains / does not contain (literal text, not regex).
    - **Task status**: derived checklist status (`todo` / `in-progress` / `completed` / `empty`), equals / does not equal.
    - **Priority**: task priority number, equals / does not equal.
    - **Starred**: whether the task is starred (core), equals yes / no.
    - **Custom property**: frontmatter key matched case-sensitively; supports all 6 operators including **exists and is not empty** / **does not exist or is empty**. Array values match if **any element** matches; keys are suggested via autocomplete.
  - Negation semantics: **does not contain** / **does not equal** require the value to exist — tasks missing that property do **not** appear. Use **does not exist or is empty** to find unfilled properties.
  - Conditions combine with **all (AND)** or **any (OR)**. Click **Add condition group** to create a nested group with its own **all (AND) / any (OR)** dropdown (its dropdown only controls that group), e.g. unfinished **AND** (**Project contains IOTO** OR **starred**).
  - Up to **3 levels of condition groups** (counting the root group): at level 3 the group's **Add condition group** button is disabled with a tooltip. Each group keeps at least 1 item (a lone leaf's delete button is disabled); to remove a subgroup, use **Remove group** in its header when the parent group has other items.
  - There is no group-level NOT: for negation use **does not equal** / **does not contain** / **does not exist or is empty** on leaves. **Settings** shows a bracketed summary under each tab (single-item groups are shown inline without brackets); long summaries truncate with `…` and show the full text on hover. Existing flat tabs work unchanged with no migration.
  - Deleting, hiding or renaming a tab keeps other open Tasks Center panes in sync and falls back the active tab to the first visible tab.
  - Three ready-to-use recipes:
    1. **Title contains X AND task status not equals completed** — finds unfinished tasks with X in the file name.
    2. **Match any**: **body text contains Y** OR **custom property Z exists and is not empty** — finds notes mentioning Y in the body or carrying property Z.
    3. **Custom property `Project` contains MyProject AND task status not equals completed** — filters by the `Project` array/scalar property without confusing it with the derived task status.
  - Tab bar capacity: on wide panes the tab bar scrolls horizontally so the right-side buttons stay reachable; in compact layouts (under 720px or mobile) custom tabs appear in the dropdown switcher menu as "name (count)".
  - Tab bar context menu (non-compact desktop tab bar): right-click a custom tab for **Edit filter tab**, **Hide filter tab**, **Move left** / **Move right** (moves among visible custom tabs, skipping hidden ones), or **New filter tab**. Right-clicking a built-in tab offers only **Hide filter tab**. All tabs together always keep at least one visible (hide is greyed out on the last visible tab). Hidden tabs can be re-enabled in **Settings → Task list → Custom filter tabs**; custom order is remembered for hidden tabs too.
  - Custom tab drag-and-drop: drag custom tabs to reorder them **only among other custom tabs** (drop indicator on the left or right half of a custom tab, with edge auto-scroll when the tab bar overflows). The 5 built-in tabs stay fixed at the front and cannot be dragged onto. In compact layouts (under 720px or mobile) use the dropdown switcher as before; no drag-and-drop or context menu there.
- In compact layouts (mobile or a narrow pane), the filter tabs collapse into a dropdown switcher that shows the active filter and opens a menu with all filters and their counts
- In compact layouts a "⋮" button sits to the right of the project switcher and runs the same actions as the desktop right-click menu (edit project spec / archive / batch create tasks)
- Centered search overlay with a dimmed backdrop, plus focus, clear, and keyboard support
- Task sorting:
  - created time
  - updated time
  - file name
  - priority
- Task grouping:
  - none
  - status
  - priority
- Collapsible group sections
- Custom property first sorting:
  - Tasks whose note frontmatter has the configured property are sorted by its value and placed first; tasks without it are placed last and still use the current sort mode
  - Equal property values fall back to the current sort mode
  - Property names are trimmed and matched exactly (case-sensitive); leave empty to turn off
  - Scalar values only (numbers compare numerically, `false` comes before `true`, dates/text use `zh-Hans-CN` collation); lists, nested objects and multi-line block scalars count as no value; `0` and `false` are valid values
  - Applies to the task list, task links modal subtasks and project notes modal task list
  - Group mode keeps its sections and only orders tasks inside each group; hierarchy display sorts flat first and then rebuilds parent/child nesting

### Custom property first sorting

Pick "Sort by custom property…" from the gear menu at the top-right of the task list, or fill in the property name in the "Task list sorting" section of the settings tab's "Task list" page:

- The property name matches a top-level scalar property in the task note's frontmatter, e.g. `Due` or `Score`; leave empty to turn off
- Direction can be ascending / descending (default ascending); it only flips the order of tasks with a value — tasks without one always stay last
- Changing the property name takes effect immediately without clearing the cache

### Task context menu

Right-click on a task row to access actions such as:

- mark or unmark as core task
- create subtask
- set or clear priority
- move the task to another task file
- delete task

Tasks can also be moved **between task files** by dragging:

- with two task views side by side, drag a card onto a card or section in the other pane — it lands at that position;
- drag onto an in-card link to another task file, onto a task row in the tasks center, or use **Move to…** — the task is appended after the last task of the target file's `任务` section (created at the end of the file if missing).

The target is written first and the source is removed only afterwards, so a failure can leave a duplicate but never loses the task. Moving a whole multi-selection follows the same rule.

Dragging also works under the **Only task blocks** filter: that mode only hides sections without any task, so every card keeps its grip; those hidden sections simply cannot be used as drop targets. The other filters (only pending / recent N / search) still hide the grip.

### Multi-select in the task view

The task view (card layout) can select several cards at once, mainly for bulk deletion:

- **`Cmd` / `Ctrl` + click a card** — add it to / remove it from the selection; clicking it again deselects it
- **`Shift` + click a card** — select from the anchor to this card (the anchor stays put; keep `Shift`-clicking to stretch or shrink the range; with `Cmd` / `Ctrl` held too, the `Cmd` / `Ctrl` behaviour wins)
- **`Shift` + edit gesture to place the caret** — `Shift` + double-click a card title, `Shift` + click a continuation or a zoomed card, or `Shift` + double-click section body text → enter editing with the caret where you clicked (Section titles still select all on `Shift` + double-click); without `Shift` nothing changes
- **Drag on an empty area** — pull a dashed box; every card the box touches is selected (a partial overlap counts). Dragging to the top or bottom edge scrolls automatically
- **`Esc`** — narrow back to the anchor card (a second `Esc` falls through to the existing "only this section" chain)
- **`Tab` / `Shift` + `Tab`** — indent all selected cards by +1 level / outdent them by -1 from their own levels (a selected parent and child keep their relative levels; a card already at level 0 / 8 or a non-task line is left unchanged)
- **`Delete` / `Backspace` or the toolbar delete button** — one shared confirmation dialog, then a **single** write deletes everything selected
- Deletion works per **block**: each card disappears together with its subtasks and continuation text
- **Drag the handle of any selected card** — the whole group moves together, keeping its original relative order (the ghost reads "N tasks")

Limits:

- With several cards selected, clicking a selected card narrows the selection instead of opening the editor (no bulk editing)
- The anchor card gets an extra outline while several cards are selected — it is both the start of `Shift`-clicking and the landing point of `↑↓` / `Enter` / editing; a single selection has no such outline (its focus ring is the marker)
- Multi-select is inactive while zoomed, while any editor is open, and in read-only mode (Markdown view)
- **A multi-selection can be dragged across files**: onto another task-view pane — the whole group is inserted at the drop position; onto an in-card task-file link or a task row in the tasks center — the group is appended after the last task of the target's `任务` section (created at the end of the file if missing)
- Indenting only changes the selected task lines; unselected subtasks and continuation text are not cascaded. If every selected item is already at its boundary, nothing changes and the selection and focus stay put
- After a cross-file group move the source selection is cleared, and the target file selects the **first** block of the group and scrolls it into view (select more cards to keep going)
- No marquee on mobile (touch drag is scrolling); `Cmd` / `Ctrl` clicking is limited by the platform as well
- The selection is transient: it is dropped when you switch files or close the view

## File Organization

The plugin does not create a database. It works directly with vault files.

- Tasks root: vault-relative folder, default `3-任务`
- Project: first-level folder under the tasks root
- Task file: first-level Markdown note under a project folder

Example:

```text
3-任务/
  Project Alpha/
    Kickoff.md
    Alpha-2026-06-15.md
  Project Beta/
    Release review.md
```

The task list only scans the first level of each project folder. Nested task hierarchy is represented with frontmatter, not nested directories.

## Frontmatter Fields

The plugin reads and writes these fields:

| Field | Type | Purpose |
| --- | --- | --- |
| `Project` | YAML list | Stores the project name |
| `UpTask` | YAML list | Stores the parent task wikilink, for example `[[Parent task]]` |
| `Priority` | scalar number | Stores task priority |
| `Subject` | YAML list | Used by topic tasks |
| `Plan` | YAML list | Used by plan tasks |
| `Starred` | boolean | Marks a task as a core task |

## Commands

The plugin currently exposes these commands:

- **Open tasks center view**
- **Open project center view**
- **Convert selected text to subtask**
- **Create task from clipboard in task view**
- **Use entry template from clipboard in task view**
- **Create task from heading link in linked task file**
- **Use entry template from heading link in linked task file**
- **Create task from block link in linked task file**
- **Use entry template from block link in linked task file**
- **Create task from selection in linked task file**
- **Use entry template from selection in linked task file**

The convert-to-subtask command:

- works only when the active file is inside the configured tasks root
- creates the new subtask in the same project folder
- inherits the current task's `Project`
- writes `UpTask` pointing to the current task
- replaces the selected text with a wikilink to the new subtask

The two clipboard commands:

- are available in all views (bind hotkeys under **Settings → Hotkeys**); when the active leaf is an IOTO task view that can be edited inline, behavior is identical to the original in-view path; in ordinary Markdown notes, PDF views, the built-in browser, the tasks center, and other views, the target task file is resolved with the same rules as **Create task from web/PDF selection** (active task note first → task opened in the tasks center → the single open task view → task file picker), and a notice names the target file without switching the current view
- the external-view path neither reads nor writes the current note's `ioto-linked-task` binding; if the target task note is also open in a task view with inline editing, the edit is committed and editing exited before writing so the external write is not overwritten
- read the system clipboard only when the command runs (desktop tries the Electron clipboard first and falls back to `navigator.clipboard.readText()`, covering mobile and popout windows); merely checking the command list reads nothing
- fold multi-line clipboard text into a single line (line breaks become spaces, whitespace is collapsed, edges are trimmed) and insert one top-level task; list prefixes and Markdown structure are kept as plain text, and `[[wikilinks]]` / `@[[deliverables]]` are injected as-is
- show a notice and leave the note unchanged when the clipboard is empty, contains no text (for example an image), or cannot be read
- for entry templates, offer only templates available for the current project with at least one prompt variable (templates without prompt variables are not candidates); a single prompt variable is filled automatically with the clipboard text (overriding any default), multiple prompt variables open the variable dialog without prefill
- insert at the same position as **Add task** / **Insert entry template** without using the selected or editing card as an anchor, keep the `{{cursor}}` / `%%Cursor%%` caret offset, enter inline editing in task views, and dispatch `{{command}}` / `{{hotkey}}` / action placeholders the same way as **Insert entry template in task view** (cancel in any dialog changes nothing)

### Heading and block link commands

Place the cursor on a heading line or inside a block of a non-task note and run one of the four heading/block link commands; on desktop the same items are available from the editor right-click menu. When the cursor is on a heading line, the block link commands behave like the heading link commands.

- Heading links are written as `[[Note#Heading]]` (characters that break heading links are sanitized the Obsidian way); block links are written as `[[Note#^block-id]]`
- `Create task ...` writes the link itself as the task line body; `Use entry template ...` passes the link string as the input text to the entry template (one prompt variable is filled automatically, multiple prompt variables open the variable dialog without prefilling, zero candidates shows a notice)
- When the target block has no block ID, one is appended to the block end (` ^id`, or `\n\n^id` for blockquotes, code blocks, tables, comments, and footnotes) with a single editor change that can be undone with `Cmd/Ctrl+Z`; existing block IDs in the buffer or metadata cache are reused without modifying the note
- If the note has several headings with the same name, a confirmation dialog asks to add a block ID to the current heading (reusing one already present) and use a block link instead; canceling changes nothing
- If the note is not bound yet: when exactly one task view (`IOTOTask`) is open, the note is bound to that task automatically and a notice names the target file, without opening the picker; when several task views are open (or none), the task file picker opens. Open task files are listed first and marked **Currently open**; typing a search query reverts to fuzzy relevance order while keeping the badge
- The same task file open in several tabs counts as one target; an explicit **Bind to task file** / **Change linked task** always opens the picker and never auto-binds
- Canceling, having no task file, or an invalid binding changes nothing (an invalid binding shows a re-bind notice); auto-bound frontmatter is only written after template validation, selection and variable collection succeed
- Tasks previewed in the tasks center / priority matrix and task notes opened in a Markdown view do not count as open task views
- These commands work only in editable Markdown views (source mode and live preview) and are hidden in reading mode or read-only views; on mobile they are available from the command palette only

### Selection commands

Select text in a non-task note and run **Create task from selection in linked task file** or **Use entry template from selection in linked task file**; the same actions are also available from the tab icon menu. On desktop, the editor right-click menu shows **Create task from selection** / **Use entry template from selection** whenever there is a non-empty selection in an editable Markdown view.

- Multi-line selections fold into a single line (line breaks become spaces, whitespace is collapsed, edges are trimmed) before writing
- `Create task ...` writes the selected text as the task line body; `Use entry template ...` passes it as the input text to the entry template (one prompt variable is filled automatically, multiple prompt variables open the variable dialog without prefilling, zero candidates shows a notice)
- The editor right-click menu gives priority to the selection: with a non-empty selection only the two selection items appear; with no selection (or a whitespace-only selection) the heading / block link items appear as before
- If the note is not bound yet: when exactly one task view (`IOTOTask`) is open, the note is bound to that task automatically and a notice names the target file, without opening the picker; when several task views are open (or none), the task file picker opens. Open task files are listed first and marked **Currently open**; typing a search query reverts to fuzzy relevance order while keeping the badge
- The same task file open in several tabs counts as one target; an explicit **Bind to task file** / **Change linked task** always opens the picker and never auto-binds
- Canceling, having no task file, or an invalid binding changes nothing (an invalid binding shows a re-bind notice); auto-bound frontmatter is only written after template validation, selection and variable collection succeed
- Tasks previewed in the tasks center / priority matrix and task notes opened in a Markdown view do not count as open task views
- These commands work only in editable Markdown views (source mode and live preview) and are hidden in reading mode or read-only views; on mobile the editor right-click menu is not available, use the command palette instead

### File link context menu

There are four entries for **Create task from file link** and **Use entry template from file link**:

- **File explorer**: right-click any single file (long-press on mobile)
- **Note editor right-click**: right-click in an editable non-task Markdown note (source mode / live preview); the two items always appear above the selection / block / heading groups, whether or not there is a selection and regardless of whether the cursor is on a heading, paragraph, or blank line
- **Note view title bar `⋯` (More options)**: with a note open (editing or reading mode, also on mobile), the two items appear in that menu
- **Command palette**: when there is an active file, the two commands **Create task from file link** and **Use entry template from file link** appear; they are hidden when no file is active. You can bind hotkeys in Settings → Hotkeys, and use them from the mobile command palette or toolbar.

Limits and behavior:

- The file explorer entry only applies to a single file; folder right-click and multi-select right-click are not included. Tab right-click, sidebar right-click, internal link right-click, canvas right-click, and graph right-click are not included
- The editor right-click entry only appears in editable Markdown views and only for non-task Markdown notes; task notes and `_project.md` do not show it (use the title bar `⋯` in reading mode)
- The title bar `⋯` applies to every `FileView` file (PDF and other attachments produce a plain `[[file.pdf]]` link); task notes keep showing the items, and clicking on the task note itself shows a self-reference notice and writes nothing
- The link is always a plain wikilink `[[linktext]]` (attachments such as images and PDFs do not get a `!` embed prefix) and is written to the currently active task note
- The active task note is the current active file when it is a task note (Markdown view or `IOTOTask` view), or the task currently opened in the active tasks center / priority matrix leaf
- When there is no active task note: exactly one open task view is used directly; several open task views open the task file picker (open files first and marked **Currently open**); no open task view opens the full picker. Fallback targets never write any binding property
- Canceling or having no task file changes nothing; if the source file is the resolved target task note itself (self-reference), a notice is shown and nothing is written
- **Never reads or writes the `ioto-linked-task` binding**: unlike the neighboring selection / heading / block entries, the file link commands ignore any existing binding and resolve the target only via "active task note → fallback"; the source note's content and frontmatter are left untouched
- **Command palette source**: the current active file (any `TFile`, including PDF / image attachments and task notes); if the source file is the target task note itself, the self-reference notice blocks it and nothing is written; the `ioto-linked-task` binding is still never read or written
- Task line placement, entry template filtering, variable injection, and success notices match the selection / heading link / block link entries

## Settings Reference

### Basic settings

- **Tasks root path**
  - Vault-relative path used to discover projects
- **Input / Output / Outcome notes root path**
  - Used for outlink counting and popover grouping
- **Open tasks center**
  - Shortcut entry from the settings tab
- **Open project center**
  - Shortcut entry from the settings tab
- **Date task date format**
  - Default: `YYYY-MM-DD`

### Task list presentation

- **Project list sorting**
  - By incomplete task count
  - By name
- **Task sort mode**
  - Created descending / ascending
  - Updated descending / ascending
  - Name ascending / descending
  - Priority descending / ascending
- **Task list sorting**
  - Custom sort property (leave empty to turn off)
  - Custom sort direction (ascending / descending)
- **Task group mode**
  - None
  - Status
  - Priority
- **Show task priority**
- **Show subtask count**

### Outlink badges

- **Show task outlink counts**
- **Show input outlink count**
- **Show output outlink count**
- **Show outcome outlink count**
- **Task list link badge backgrounds**
  - `Multicolor` (default)
  - `Monochrome`

### Task types

You can enable or disable each creation type individually:

- normal
- date
- topic
- plan

At least one task type must remain enabled.

### Task templates

Each task type has an independent template configuration:

- source mode: `file` or `inline`
- template file path (shown only in `file` mode)
- inline template content (shown only in `inline` mode)

> The page only shows the input area for the current source. Switching sources never clears the other side's content; switching back restores it unchanged.

- File mode: when no path is configured, enter a path manually (press Enter to submit) or use **Choose template** / **Clear**.
- When a path is configured it is shown as a clickable link. Clicking it closes the settings dialog and opens the template note in reading mode in a new tab.
- If the template file is missing or fails to open, a Notice reports it; use **Choose template** to pick another file, or **Clear** and enter a new path.

Templater integration is optional. If you use template files handled by Templater, configure the corresponding template path here.

### Template import and export

Both **Task Entry Templates** and **Batch Task Templates** support import / export. Each section heading row places **Import templates** and **Export templates** before **Add template**:

- **Export templates**: opens a selection dialog listing template names and project scopes for the current section, all selected by default; use **Select all** / **Clear** to adjust. The confirm button shows the selected count (**Export (N)**) and is disabled at 0, while **Cancel** or closing the dialog produces no file. Confirming exports only the selected templates as one JSON file in settings-list order (the button is disabled when the list is empty). The export never includes the enable toggle, so importing into another vault cannot turn the feature on unexpectedly.
  - File name: `ioto-tasks-center-entry-templates-YYYYMMDD-HHmmss.json` / `ioto-tasks-center-batch-templates-YYYYMMDD-HHmmss.json` (local time)
  - Structure: `{ format: "ioto-tasks-center-templates", version: 1, kind: "entry" | "batch", exportedAt, templates: [...] }`
  - Partially exported files can still be imported normally; bundle format, fields, and file name rules are unchanged
  - Desktop triggers a download; mobile writes the file into a vault attachment path (following your attachment location setting) and shows the path in a Notice so you can open or share it in the vault
- **Import templates**: pick a local `.json` file (up to 5 MB). After parsing and validation, a preview dialog shows templates to add, renamed items, skipped duplicates, skipped invalid entries, and missing project warnings; nothing is written until you click **Import**, and **Cancel** leaves settings unchanged.
  - Accepts the bundle format above and plain arrays of template objects (the template type is detected from fields)
  - Import always **appends and merges**; existing templates are never deleted or overwritten, and the enable toggle is unchanged
  - Merge rules:
    - Same `id` and identical content as an existing template → treated as a duplicate and skipped
    - Same `id` with different content → a new `id` is generated so later edit / delete actions never target the wrong template
    - Name collides with an existing or newly imported template → appends a copy suffix, then `2`, `3`, … if still taken
    - Invalid entries (empty name, entry content whose first non-empty line is not a task item, batch content with no list items) → skipped and listed in the preview and summary
    - Project scope is kept as-is; projects missing from the current vault are flagged in the preview and in a Notice
  - A completion Notice summarizes imported, skipped duplicates, renamed, and skipped invalid counts

### Entry templates and deliverables

Entry templates let you quickly insert a task entry in the task view. Configure template content under **Settings → IOTO Tasks Center → Entry templates**; built-in variables include `{{date}}`, `{{time}}`, `{{project}}`, `{{subject}}`, `{{cursor}}`, plus custom `{{variable}}` prompts.

Right-click a task card in the task view and choose **Create task from deliverable using entry template** to fill the template's `{{deliverable}}` with the deliverable marked by `@[[…]]` on that task line and create a new task:

Besides right-clicking a card, you can also run **Use entry template from deliverable (selected task)** from the command palette, or bind a hotkey for it under **Settings → Hotkeys**. The command is available only when the task view is writable and exactly one card is selected. On mobile, add it via **Settings → Toolbar**.

- Example template content: `- [ ] Split {{deliverable}} into the vault` (`{{deliverable}}` is already a full wikilink — do not wrap it in `[[ ]]`)
- For multiple deliverables use numbered variables: `{{deliverable1}}`, `{{deliverable2}}`, … in the order the source line's deduplicated `@[[…]]` links appear; `{{deliverable}}` is equivalent to `{{deliverable1}}`
- When the template uses ≥2 distinct numbered variables, a read-only confirm dialog lists the mapping (e.g. `deliverable1 → [[A]]`); canceling writes nothing
- Only entry templates available for the current project whose content uses `{{deliverable}}` or numbered variables (`{{deliverable1}}`, `{{deliverable2}}`, …) are listed
- Legacy templates with only `{{deliverable}}` and multiple source `@[[…]]` still ask you to pick one; out-of-range numbers are not auto-filled and remain in the variable prompt (prefilled with any default)
- Invalid numbers like `{{deliverable0}}` or `{{deliverable01}}` are treated as ordinary prompted variables; `@[[…]]` in indented continuation lines does not count
- Other prompted variables in the template are still asked in the usual dialog

#### In-editor quick reference, completion, and live validation

The create / edit entry template dialog shows a syntax card below the content box with two tabs at the top: **Action preview** and **Quick reference** (defaults to **Action preview**; switch with a click or `←` / `→` / `Home` / `End`), and the content area scrolls within a capped height; it also offers a completion popover when you type `{{`:

- The quick-reference panel has five collapsible groups (basics / built-in and custom variables / command placeholders / action placeholders / limits and safety) plus a read-only **Syntax help** dialog
- Clicking a variable, keyword, key, or wait chip inserts the corresponding placeholder at the caret (command / action rule chips insert a skeleton and place the caret at the value); the two **Example** buttons append a complete example at the end of the content
- Typing `{{` in the content opens completion: candidates are filtered by keyword, variable name, command name / ID, hotkey, whitelisted key, or wait duration; `↑` / `↓` navigate, `Enter` / `Tab` accept, `Esc` closes; the `{{` and the caret must be on the same line, `\{{` escapes do not trigger it, and `{{input:` provides no completion
- While the completion popover is open it consumes navigation / accept / close keys; once closed, `Enter` / `Tab` / `Shift+Tab` follow the list-editing rules as before; IME composition neither triggers nor intercepts it
- The **Action preview** tab previews the action chain live: command, hotkey, input, key, and wait steps are listed in content order, and issues such as empty command, invalid key, invalid wait, invalid hotkey, or total waits over 30000 ms are reported; the preview is advisory only and never blocks saving (whether a command is registered or a hotkey is bound is not checked); validation keeps refreshing while you edit on the **Quick reference** tab, and the Action preview tab shows an issue-count badge when problems exist without switching tabs automatically

#### Command placeholders

Entry template content can also trigger commands after the template has been written:

- `{{command:<command ID>}}`: triggers exactly by command ID, e.g. `{{command:ioto-settings:ioto-run-task}}`
- `{{hotkey:<hotkey>}}`: looks up the command by the current keymap and triggers it (keys are not simulated), e.g. `{{hotkey:Alt+1}}`; supported modifiers include `Alt`, `Ctrl`, `Shift`, `Meta` (`Cmd`/`Command`), `Option`, and `Mod` (`Meta` on macOS, `Ctrl` elsewhere)
- Placeholders can appear inline on a task line or on their own line; they are stripped from the written content wherever they are (never prompted as variables or left in the task). Putting them on the last line is recommended
- Use `\{{command:...}}` / `\{{hotkey:...}}` to output literal braces without triggering anything
- Multiple placeholders are triggered in the order they appear, but commands cannot be awaited; for commands that open dialogs or switch files, write **one command per template**
- After the template is written, the new entry stays in editing state: before dispatching commands the plugin only performs a non-destructive save (without leaving edit mode), so commands that rely on the active editor — such as `{{hotkey:...}}` — trigger normally
- Boundary: the plugin itself never leaves editing state, but if the target command switches views, closes the note, or otherwise changes the active editor, the original card editing state is not guaranteed after the command finishes
- If a command is not registered, a hotkey has no match or matches multiple commands, a placeholder is empty, or execution fails, the template is still inserted and a Notice reports the template name and the placeholder text
- `{{hotkey:...}}` depends on the local keymap; on another device or mobile it may find no binding — use `{{command:...}}` instead. Templater template command IDs embed the in-vault template path and must be updated if the path changes
- Placeholders can trigger any registered command (including destructive ones); use them carefully in templates

#### Action placeholders (input / key / wait)

Besides command placeholders, entry templates support serially executed "action placeholders" that run in content order after the template is written and the new entry enters editing state:

| Placeholder | Value format | Meaning |
| --- | --- | --- |
| `{{input:<text>}}` | Literal text (single line, no `{` / `}`, trimmed) | Inserts literal text into the current input target (native insertion / CodeMirror transaction, no key events) |
| `{{key:<key>}}` | Whitelisted key (see table below) | Sends one semantic key to the current input target |
| `{{wait:<ms>}}` | Positive integer; max 10000 ms per step, 30000 ms per action chain | Waits the given milliseconds before the next step |

Examples:

```markdown
- [ ] Capture idea: {{cursor}}
{{input:【TBD】}}
{{key:Enter}}
{{input:Follow-up task}}
```

```markdown
- [ ] Create input: {{cursor}}
{{hotkey:Alt+1}}
{{wait:800}}
{{key:Enter}}
```

- All five keywords (`command`, `hotkey`, `input`, `key`, `wait`) share one queue and run in content order; they are stripped wherever they appear (inline or on their own line), never prompted as variables, and never left in the task content; use `\{{input:abc}}` to output literal braces; a placeholder on its own line is removed together with that line
- `input` / `key` / `wait` await their own completion before the next step (so after Enter splits a line or Tab reindents and the editor is rebuilt, the next step still targets the new editor); `command` / `hotkey` still return immediately, so add `{{wait:<ms>}}` after a command when a dialog needs time
- An empty `input` value, a `key` outside the whitelist, or a non-positive-integer `wait` value is treated as an invalid action
- Input target priority (re-resolved on every step): (1) the focused editable control (`<input>` / `<textarea>` that are not disabled/read-only, `contenteditable`, or `.cm-content`); (2) otherwise the new entry's live inline editor (card / continuation / section edit); (3) otherwise stop with a notice
- If any action (`input` / `key` / `wait`) fails (empty value, invalid key, invalid wait, missing target, key not accepted, wait budget exceeded, …), a Notice reports the template name and placeholder text and **the remaining actions are stopped immediately**; the template itself is already written and is not rolled back
- Command placeholders (`command` / `hotkey`) keep their existing behavior: unbound / ambiguous / not ready / failed commands only show a Notice and continue with the remaining placeholders
- When an entry template is triggered from a non-task note (bound task), action placeholders are also dispatched in content order after the entry is written: `command` / `hotkey` / `wait` dispatch globally without switching the current note; `input` / `key` act on the currently focused editable control (usually the source note editor), and show a notice and stop the remaining actions when no focus target is available

Key whitelist and semantics:

| Key | Semantics in the card editor |
| --- | --- |
| `Enter` | Splits the line at the caret and creates a new sibling task (enters edit mode) |
| `Shift+Enter` | Enters / creates the continuation block |
| `Mod+Enter` | Inserts `<br>` |
| `Tab` / `Shift+Tab` | Indent +1 / -1 |
| `Escape` (alias `Esc`) | Commits and exits edit mode |
| `Backspace` / `Delete` / `ArrowUp` / `ArrowDown` / `ArrowLeft` / `ArrowRight` / `Home` / `End` | Basic editing and caret movement |

- In the card editor, pressing `Mod+Enter` directly on a link (or at the end of a link) opens the link as Obsidian does by default (in a new tab); otherwise it inserts `<br>`. The template action `{{key:Mod+Enter}}` always only inserts `<br>`
- Continuation editor: supports `Enter` / `Shift+Enter` (line break), `Escape`, and basic editing/caret keys; `Tab` / `Shift+Tab` / `Mod+Enter` are not supported
- Section editor: supports `Enter` / `Shift+Enter` (line break), `Escape`, and basic editing/caret keys; `Tab` / `Shift+Tab` / `Mod+Enter` are not supported
- Only `Shift` / `Mod` modifiers are supported: allowed combinations are `Enter` / `Shift+Enter` / `Mod+Enter` and `Tab` / `Shift+Tab`; other keys reject modifiers; use `{{hotkey:...}}` for command hotkeys such as `Alt+1`
- When focus is in a dialog / external input / external CodeMirror editor: only `Enter`, `Escape`, and arrow keys (without `Shift` / `Mod`) are supported, dispatched as synthetic `keydown` events with no `keypress` / `beforeinput` and no browser default behavior (such as form submission or Tab focus traversal); external CodeMirror only supports `Enter` to insert a line break and returns unsupported for other keys
- The plugin does not simulate system-level key presses or support arbitrary key combinations; `input` is constrained by the placeholder regex, so its text cannot contain `{` or `}` and must be single-line (use `{{key:Enter}}` / `{{key:Shift+Enter}}` for line breaks / new tasks)
- Non-numeric, zero, negative, and decimal `wait` values are invalid; values above 10000 ms take effect as 10000 ms; if the accumulated wait exceeds 30000 ms, a notice is shown and the remaining actions are stopped
- Safety reminder: action chains can type into and confirm dialogs (including destructive confirmations); review the action placeholders in a template carefully before using it

## Quick Start

### 1. Prepare your folder structure

Create a tasks root such as:

```text
3-任务/
  My Project/
```

### 2. Open the Tasks center

Use either:

- the plugin command palette entry
- the button in plugin settings

### 3. Create your first task

- Select a project
- Click the add-task action
- Choose a task type
- For non-date tasks, enter:
  - title
  - optional priority
  - whether it is a core task

### 4. Build hierarchy

- Drag a task onto another task to make it a subtask
- Or use the task context menu to create a subtask directly

### 5. Review progress

- Use status badges to see checklist progress
- Hover the status badge to inspect incomplete checklist items
- Hover outlink or subtask badges to navigate related notes quickly

## Usage Examples

### Example 1: Daily project review

- Open **Tasks center**
- Switch to **Core tasks**
- Sort by priority
- Hover the `In progress` badge to inspect unfinished checklist items
- Open the task note directly from the checklist popover if needed

### Example 2: Build a task hierarchy

- Create a parent task called `Launch plan`
- Right-click it and choose **Add subtask**
- Create subtasks such as `Draft copy`, `Prepare assets`, and `QA review`
- Hover the subtask-count badge to jump across direct subtasks quickly

### Example 3: Track note relationships

- Configure input, output, and outcome root paths
- Enable outlink counts
- Hover the outlink badge to see linked notes under those roots
- Click a linked note to open it in the preview pane

## Installation

### Option 1: Community Plugins

If the plugin is available in the Obsidian community catalog:

1. Open **Settings → Community plugins**
2. Disable safe mode if needed
3. Search for `IOTO Tasks Center`
4. Install and enable it

### Option 2: Manual installation

1. Download the latest release assets from [GitHub Releases](https://github.com/shawndotty/ioto-tasks-center/releases)
2. Copy these files into:

   ```text
   <YourVault>/.obsidian/plugins/ioto-tasks-center/
   ```

3. Required files:
   - `main.js`
   - `manifest.json`
   - `styles.css`
4. Reload Obsidian
5. Enable the plugin in **Settings → Community plugins**

## Development

```bash
npm install
npm run dev
```

Other scripts:

```bash
npm run build
npm test
npm run lint
```

## Compatibility Notes

- The plugin is not desktop-only and is intended to work on both desktop and mobile.
- Some interactions are naturally more convenient on desktop, especially:
  - drag and drop for task hierarchy
  - hover-based preview and popovers
- The plugin works with plain Markdown notes inside your vault and does not require a remote service.
- Templater is optional, not required.

## Troubleshooting

### The plugin view is empty

Check the following:

- the tasks root path exists
- your project folders are directly under the tasks root
- your task notes are directly inside the project folder, not nested deeper

### My task does not appear in the list

Possible causes:

- the file is not under the configured tasks root
- the file is inside a nested subfolder that is not scanned
- the current filter tab hides it
- the current search query filters it out

### Drag and drop does not behave as expected

Check whether:

- you are trying to drop a task onto itself
- you are trying to drop a task onto one of its descendants
- the target task is valid and visible

### Outlink badges do not appear

Check whether:

- **Show task outlink counts** is enabled
- the corresponding input/output/outcome root paths are configured correctly
- the task note actually links to notes inside those root folders
- the count is greater than zero, because zero-value badges are hidden

### Status popover is empty

This is expected when the task note has no incomplete checklist items.

### Downloads from GitHub are slow or blocked

You can still install manually by:

- building locally with `npm run build`
- copying `main.js`, `manifest.json`, and `styles.css` into the plugin folder yourself

## Release History

Release dates below are based on the repository's GitHub Releases page.

### 2.1.1 — 2026-06-15

- Native submenu behavior for subtask creation
- Core tasks tab moved to the first position and made the default
- Incomplete checklist popover on `To do` and `In progress` badges
- Priority and core-task options in the task-creation modal
- Optional subtask-count badges
- Multicolor or monochrome badge background mode

### 2.1.0 — 2026-06-10

- Collapsible subtasks
- Outlink preview improvements
- Delete-task action in the task context menu
- Search popover workflow
- Context-menu-based subtask creation
- Core-task star badge
- Simplified priority options

### 2.0.9 — 2026-06-07

- Added Project center
- Project grouping by category in the Tasks center
- Drag-and-drop feedback improvements
- Core-task marking
- Input / output / outcome note visibility and counting support
- Settings page improvements

### 2.0.8 — 2026-06-05

- Version alignment update for the broader IOTO release line

### 1.0.0 — 2026-06-04

- Initial public release

## License

0-BSD
