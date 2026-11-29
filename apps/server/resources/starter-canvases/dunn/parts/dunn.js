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
  const {
    tasksData,
    dependenciesData,
    resourcesData,
    assignmentsData,
    ...rest
  } = config;
  return new ProjectModel({
    autoSetConstraints: true,
    hoursPerDay: 24,
    daysPerWeek: 7,
    daysPerMonth: 30,
    ...(tasksData && !rest.tasks ? { tasks: tasksData } : {}),
    ...(dependenciesData && !rest.dependencies ? { dependencies: dependenciesData } : {}),
    ...(resourcesData && !rest.resources ? { resources: resourcesData } : {}),
    ...(assignmentsData && !rest.assignments ? { assignments: assignmentsData } : {}),
    ...rest,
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
    tasks: serializeTasks(project.taskStore.rootNode.children ?? []),
    dependencies: project.dependencyStore.records.map((dep) =>
      serializeRecord(dep, ["id", "fromTask", "toTask", "type", "lag"]),
    ),
    resources: project.resourceStore.records.map((res) =>
      serializeRecord(res, ["id", "name", "role"]),
    ),
    assignments: project.assignmentStore.records.map((asgn) =>
      serializeRecord(asgn, ["id", "event", "resource", "units"]),
    ),
  };
}

/** Mount a Gantt chart into `el` with Portal canvas defaults. */
export function gantt(el, options = {}) {
  const { features, ...rest } = options;
  const projectStart =
    options.startDate ??
    (options.project?.startDate ? new Date(options.project.startDate) : undefined);
  const defaultSpan =
    projectStart && !options.endDate
      ? {
          startDate: projectStart,
          endDate: new Date(projectStart.getTime() + 18 * 86400000),
        }
      : {};
  return new Gantt({
    appendTo: resolveTarget(el),
    rowHeight: 34,
    barMargin: 6,
    viewPreset: "weekAndDay",
    tickSize: 64,
    autoAdjustTimeAxis: false,
    columns: [
      { type: "name", width: 220 },
      { type: "startdate", width: 112 },
      { type: "duration", width: 76 },
    ],
    features: {
      projectLines: false,
      ...features,
    },
    ...defaultSpan,
    ...rest,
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
    viewPreset: "weekAndDay",
    tickSize: 64,
    autoAdjustTimeAxis: false,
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
