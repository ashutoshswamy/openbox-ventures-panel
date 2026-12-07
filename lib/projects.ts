// Shared by the project pages, the board (client) and the actions. Values match the checks in the projects migration.
export const STATUS = { todo: "To do", in_progress: "In progress", review: "Review", done: "Done" } as const;
export const PRIORITY = { urgent: ["Urgent", "badge-red"], high: ["High", "badge-amber"], normal: ["Normal", ""], low: ["Low", "badge-blue"] } as const;
export type Status = keyof typeof STATUS;
export type Priority = keyof typeof PRIORITY;

export type Card = {
  id: string; title: string; status: Status; priority: Priority; due_on: string | null; position: number;
  assignee: { full_name: string; avatar_url: string | null } | null;
  sub?: [done: number, total: number]; // subtasks, board cards only
};

// urgent first, then nearest due date, undated last
const rank = Object.keys(PRIORITY);
export const byPriority = (a: Card, b: Card) =>
  rank.indexOf(a.priority) - rank.indexOf(b.priority) || (a.due_on ?? "9999").localeCompare(b.due_on ?? "9999");
