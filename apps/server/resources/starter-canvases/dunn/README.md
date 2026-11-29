# dunn: scheduling, Gantt, Calendar, TaskBoard, and Timeline

```js
import {
  createProject,
  serializeProject,
  gantt,
  calendar,
  taskBoard,
  scheduler,
  treeGrid,
  Gantt,
  Calendar,
  TaskBoard,
  Scheduler,
  ProjectModel,
  DateHelper,
} from "./~lib/personal/dunn/parts/dunn.js";
```

Dunn puts **Gantt**, **Calendar**, **TaskBoard**, **Scheduler**, and **TreeGrid** on a single reactive `ProjectModel` with automatic dependency scheduling (predecessor/successor dates, parent rollups, milestones, percent done, and resource assignments).

## Core API

- `createProject({ startDate, tasksData, dependenciesData, resourcesData, assignmentsData })`
  - Returns a `ProjectModel` (`autoSetConstraints: true`).
  - Listen for edits with `project.on("dataReady", () => ...)` or store events (`project.taskStore.on("change", ...)`).
  - `serializeProject(project)` returns plain JSON (`{ startDate, tasksData, dependenciesData, resourcesData, assignmentsData }`) ready for `canvas.setState({ project: serializeProject(project) })`.
- `gantt(el, { project, columns?, viewPreset?, features?, taskRenderer? })`
  - Interactive Gantt with drag-to-reschedule, resize, dependency arrows, milestones (`duration: 0`), parent task rollups, and inline cell editing.
- `calendar(el, { project, date?, mode?, modes?, sidebar? })`
  - Day / Week / Month / Agenda calendar view. Pass `project` directly to display project tasks on the calendar, or pass `events` / `resources` for a standalone calendar.
- `taskBoard(el, { project, columnField?, columns?, headerItems?, bodyItems?, footerItems? })`
  - Drag-and-drop kanban board backed by the same `project.taskStore`. Moving a card updates its `status` field in the Gantt and Calendar immediately.
- `scheduler(el, { project, startDate?, endDate?, columns?, viewPreset? })`
  - Resource timeline showing assignments per person/resource across time.
- `treeGrid(el, { store | data, columns })`
  - Hierarchical virtualized tree table.

Status classes supported out of the box (pass via `taskRenderer` / `eventRenderer` / card `cls`):
`status-open`, `status-in_progress`, `status-waiting`, `status-done`, `status-blocked`.

## Traps (measured in the sandbox)

- `dunn.js` loads `dunn.min.css` (and icon font) itself and waits for it (top-level `await`): import it from a `<script type="module">` and add no `<link>`.
- Every Dunn widget fills its container's height. **Always give the mount element a concrete CSS height** (e.g. `flex: 1; min-height: 0;` inside a `height: 100vh` flex layout, or `height: 520px`), otherwise the widget collapses to 0px.
- When rendering multiple tabs (Gantt / Calendar / Board / Timeline), either destroy and mount the active view into a single sized host element (cleanest, zero hidden-layout sizing bugs) or call `widget.refresh()` when unhiding.
- Always call `widget.destroy()` before remounting into the same container.
- Theme colors follow Portal's active light/dark theme automatically via CSS custom properties — do not hardcode light or dark backgrounds.
- No `localStorage` is available inside a canvas sandbox: persist edits through `canvas.setState(...)` and reload from `canvas.state` on `canvas.ready`.

## Example

```html
<div id="gantt" style="height: 520px"></div>
<script type="module">
  import { createProject, gantt, serializeProject } from "./~lib/personal/dunn/parts/dunn.js";
  await canvas.ready;
  const project = createProject(
    canvas.state.project ?? {
      startDate: "2026-05-04",
      tasksData: [
        { id: 1, name: "Plan trip", startDate: "2026-05-04", duration: 3, status: "in_progress", percentDone: 50 },
        { id: 2, name: "Book flights", startDate: "2026-05-07", duration: 2, status: "open" },
      ],
      dependenciesData: [{ id: 1, fromTask: 1, toTask: 2 }],
    },
  );
  const view = gantt("#gantt", { project });
  project.on("dataReady", () => canvas.setState({ project: serializeProject(project) }));
</script>
```
