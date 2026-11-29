// Canvas glue for Dunn: Gantt, Calendar, TaskBoard, Scheduler, and TreeGrid on a shared ProjectModel.
//   import { createProject, gantt, calendar, taskBoard, scheduler } from "./~lib/personal/dunn/parts/dunn.js";
export {
  AssignmentModel,
  Calendar,
  DateHelper,
  DependencyModel,
  DomHelper,
  EventModel,
  Gantt,
  Grid,
  LocaleManager,
  ProjectModel,
  ResourceModel,
  Scheduler,
  StringHelper,
  TaskBoard,
  TaskModel,
  TreeGrid,
} from "./dunn.bundle.min.js";

import {
  Calendar,
  Gantt,
  ProjectModel,
  Scheduler,
  TaskBoard,
  TreeGrid,
} from "./dunn.bundle.min.js";

// Keep `.dark` on <html> synced with Portal's canvas appearance even when tailwind-theme.js is not loaded.
const root = document.documentElement;
function syncAppearanceClass() {
  root.classList.toggle("dark", getComputedStyle(root).colorScheme === "dark");
}
syncAppearanceClass();
new MutationObserver(syncAppearanceClass).observe(
  document.getElementById("t3-theme") || document.head,
  { childList: true, characterData: true, subtree: true },
);

// Load the combined stylesheet before any importer mounts widgets so row and bar measurements match Portal's theme.
const cssHref = new URL("dunn.min.css", import.meta.url).href;
if (![...document.styleSheets].some((sheet) => sheet.href === cssHref)) {
  const link = Object.assign(document.createElement("link"), {
    rel: "stylesheet",
    href: cssHref,
  });
  link.setAttribute("data-dunn-theme", "");
  const anchor = document.getElementById("t3-canvas-kit");
  if (anchor) anchor.after(link);
  else document.head.prepend(link);
  await new Promise((resolve) => {
    link.onload = link.onerror = resolve;
  });
}

function resolveTarget(el) {
  const target = typeof el === "string" ? document.querySelector(el) : el;
  if (!target) throw new Error(`dunn: mount element not found (${String(el)})`);
  return target;
}

/**
 * Create a shared reactive ProjectModel that Gantt, Calendar, TaskBoard, Scheduler, and TreeGrid
 * can all mount on simultaneously. Edits in one view propagate automatically to every other view.
 */
export function createProject(config = {}) {
  return new ProjectModel({
    autoSetConstraints: true,
    hoursPerDay: 8,
    daysPerWeek: 5,
    daysPerMonth: 20,
    ...config,
  });
}

/** Extract plain JSON data from a ProjectModel suitable for `canvas.setState({ project: ... })`. */
export function serializeProject(project) {
  const serializeRecord = (record, fields) => {
    const out = {};
    for (const key of fields) {
      const val = record[key];
      if (val !== undefined && val !== null) {
        out[key] = val instanceof Date ? val.toISOString().slice(0, 10) : val;
      }
    }
    return out;
  };
  const serializeTasks = (records) =>
    records.map((task) => {
      const base = serializeRecord(task, [
        "id",
        "name",
        "startDate",
        "endDate",
        "duration",
        "durationUnit",
        "percentDone",
        "status",
        "note",
        "expanded",
        "manuallyScheduled",
      ]);
      if (task.children?.length) {
        base.children = serializeTasks(task.children);
      }
      return base;
    });
  return {
    startDate:
      project.startDate instanceof Date
        ? project.startDate.toISOString().slice(0, 10)
        : project.startDate,
    tasksData: serializeTasks(project.taskStore.rootNode.children ?? []),
    dependenciesData: project.dependencyStore.records.map((dep) =>
      serializeRecord(dep, ["id", "fromTask", "toTask", "type", "lag"]),
    ),
    resourcesData: project.resourceStore.records.map((res) =>
      serializeRecord(res, ["id", "name", "role"]),
    ),
    assignmentsData: project.assignmentStore.records.map((asgn) =>
      serializeRecord(asgn, ["id", "event", "resource", "units"]),
    ),
  };
}

/** Mount a Gantt chart into `el` with Portal canvas defaults. */
export function gantt(el, options = {}) {
  return new Gantt({
    appendTo: resolveTarget(el),
    rowHeight: 34,
    barMargin: 6,
    viewPreset: "weekAndDayLetter",
    columns: [
      { type: "name", width: 220 },
      { type: "startdate", width: 96 },
      { type: "duration", width: 76 },
    ],
    ...options,
  });
}

/** Mount a Calendar (day / week / month / agenda) into `el`. */
export function calendar(el, options = {}) {
  return new Calendar({
    appendTo: resolveTarget(el),
    sidebar: false,
    ...options,
  });
}

/** Mount a TaskBoard (kanban board backed by the shared ProjectModel) into `el`. */
export function taskBoard(el, options = {}) {
  return new TaskBoard({
    appendTo: resolveTarget(el),
    useDomTransition: false,
    columnField: "status",
    columns: [
      { id: "open", text: "To do" },
      { id: "in_progress", text: "In progress" },
      { id: "waiting", text: "Waiting" },
      { id: "done", text: "Done" },
    ],
    ...options,
  });
}

/** Mount a resource Scheduler timeline into `el`. */
export function scheduler(el, options = {}) {
  return new Scheduler({
    appendTo: resolveTarget(el),
    rowHeight: 42,
    barMargin: 6,
    viewPreset: "weekAndDayLetter",
    columns: [{ text: "Person", field: "name", width: 160 }],
    ...options,
  });
}

/** Mount a TreeGrid into `el`. */
export function treeGrid(el, options = {}) {
  return new TreeGrid({
    appendTo: resolveTarget(el),
    rowHeight: 34,
    ...options,
  });
}
