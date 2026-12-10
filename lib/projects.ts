// Shared by the project pages, the board (client) and the actions. Values match the checks in the projects migration.
export const STATUS = { todo: "To do", in_progress: "In progress", review: "Review", done: "Done" } as const;
export const PRIORITY = { urgent: ["Urgent", "badge-red"], high: ["High", "badge-amber"], normal: ["Normal", ""], low: ["Low", "badge-blue"] } as const;
export type Priority = keyof typeof PRIORITY;

// Board columns. Logistics projects: the fixed four. Space boards: the space's columns (space_columns), same keys
// for todo / done, custom ones start with "c_". "done" = finished everywhere.
export type Column = { key: string; name: string };
export const DEFAULT_COLUMNS: Column[] = Object.entries(STATUS).map(([key, name]) => ({ key, name }));
export const statusName = (cols: Column[], key: string) => cols.find((c) => c.key === key)?.name ?? STATUS[key as keyof typeof STATUS] ?? key;
export const isStatusKey = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9_]{1,40}$/.test(v);

export type Card = {
  id: string; title: string; status: string; priority: Priority; due_on: string | null; position: number;
  assignee: { full_name: string; avatar_url: string | null } | null;
  sub?: [done: number, total: number]; // subtasks, board cards only
  board?: string; // board name, in a space's views (tasks from several boards)
};

// urgent first, then nearest due date, undated last
const rank = Object.keys(PRIORITY);
export const byPriority = (a: Card, b: Card) =>
  rank.indexOf(a.priority) - rank.indexOf(b.priority) || (a.due_on ?? "9999").localeCompare(b.due_on ?? "9999");
