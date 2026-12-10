"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireMe, requireStaff } from "@/lib/me";
import { db } from "@/lib/supabase";
import { str } from "@/lib/util";
import { isStatusKey, PRIORITY } from "@/lib/projects";

// RLS (projects migration) decides who may touch which project; these only shape the writes.

const done = () => revalidatePath("/", "layout"); // dashboard reminders read tasks too
const status = (v: unknown) => (isStatusKey(v) ? v : "todo"); // RLS checks it is a column of the board
const priority = (v: unknown) => (typeof v === "string" && v in PRIORITY ? v : "normal");

export async function createProject(fd: FormData) {
  const me = await requireStaff();
  const name = str(fd, "name");
  if (!name) return "Name the project";
  const { data, error } = await db().from("projects").insert({ name, description: str(fd, "description"), created_by: me.id }).select("id").single();
  if (error) return error.message;
  done();
  redirect(`/projects/${data.id}`);
}

// ── entertainment spaces (RLS: entertainment staff create; the creator and admins manage) ──

export async function createSpace(fd: FormData) {
  const me = await requireMe();
  const name = str(fd, "name");
  if (!name) return "Name the space";
  const { error } = await db().from("spaces").insert({ name, created_by: me.id });
  if (error) return error.message;
  done();
}

export async function renameSpace(fd: FormData) {
  await requireMe();
  const name = str(fd, "name");
  if (!name) return "Name the space";
  const { data, error } = await db().from("spaces").update({ name }).eq("id", str(fd, "id")).select("id");
  if (error) return error.message;
  if (!data?.length) return "Only the space owner can rename it";
  done();
}

export async function deleteSpace(fd: FormData) {
  await requireMe();
  const { data, error } = await db().from("spaces").delete().eq("id", str(fd, "id")).select("id");
  if (error) return error.message;
  if (!data?.length) return "Only the space owner can delete it";
  done();
}

export async function addSpaceMember(fd: FormData) {
  await requireMe();
  const { error } = await db().from("space_members").insert({ space_id: str(fd, "space_id"), employee_id: str(fd, "employee_id") });
  if (error) return error.code === "23505" ? "Already in this space" : "You can't add this person";
  done();
}

// owner removes anyone; a member removes themselves (leave)
export async function removeSpaceMember(fd: FormData) {
  await requireMe();
  const { error } = await db().from("space_members").delete().eq("space_id", str(fd, "space_id")).eq("employee_id", str(fd, "employee_id"));
  if (error) return error.message;
  done();
}

export async function createBoard(fd: FormData) {
  const me = await requireMe();
  const name = str(fd, "name");
  if (!name) return "Name the board";
  const { data, error } = await db().from("projects").insert({ name, description: str(fd, "description"), created_by: me.id, space_id: str(fd, "space_id") }).select("id").single();
  if (error) return error.message;
  done();
  redirect(`/projects/${data.id}`);
}

// ── space columns (RLS: anyone in the space; todo / done and columns with tasks can't be removed) ──

export async function addColumn(fd: FormData) {
  await requireMe();
  const name = str(fd, "name");
  const space_id = str(fd, "space_id");
  if (!name || !space_id) return "Name the column";
  const sb = db();
  // new columns go before Done
  const { data: cols } = await sb.from("space_columns").select("key, position").eq("space_id", space_id);
  const before = Math.max(0, ...(cols ?? []).filter((c) => c.key !== "done").map((c) => c.position));
  const doneAt = cols?.find((c) => c.key === "done")?.position ?? before + 2;
  const { error } = await sb.from("space_columns").insert({ space_id, key: `c_${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`, name, position: (before + doneAt) / 2 });
  if (error) return error.message;
  done();
}

export async function renameColumn(fd: FormData) {
  await requireMe();
  const name = str(fd, "name");
  if (!name) return "Name the column";
  const { data, error } = await db().from("space_columns").update({ name }).eq("space_id", str(fd, "space_id")).eq("key", str(fd, "key")).select("key");
  if (error) return error.message;
  if (!data?.length) return "This column is gone";
  done();
}

// swap with the neighbour on the left (-1) or right (1)
export async function moveColumn(spaceId: string, key: string, dir: -1 | 1) {
  await requireMe();
  const sb = db();
  const { data: cols } = await sb.from("space_columns").select("key, position").eq("space_id", spaceId).order("position");
  const i = cols?.findIndex((c) => c.key === key) ?? -1;
  const other = cols?.[i + dir];
  if (i < 0 || !other) return;
  const me = cols![i];
  const [a, b] = await Promise.all([
    sb.from("space_columns").update({ position: other.position }).eq("space_id", spaceId).eq("key", me.key),
    sb.from("space_columns").update({ position: me.position }).eq("space_id", spaceId).eq("key", other.key),
  ]);
  if (a.error || b.error) return (a.error ?? b.error)!.message;
  done();
}

export async function deleteColumn(fd: FormData) {
  await requireMe();
  const { data, error } = await db().from("space_columns").delete().eq("space_id", str(fd, "space_id")).eq("key", str(fd, "key")).select("key");
  if (error) return error.message;
  if (!data?.length) return "Move its tasks out first. To do and Done always stay.";
  done();
}

export async function updateProject(fd: FormData) {
  await requireMe();
  const name = str(fd, "name");
  if (!name) return "Name the project";
  const { data, error } = await db().from("projects").update({ name, description: str(fd, "description") }).eq("id", str(fd, "id")).select("id");
  if (error) return error.message;
  if (!data?.length) return "Only the project owner can change it";
  done();
}

export async function deleteProject(fd: FormData) {
  await requireMe();
  const { data, error } = await db().from("projects").delete().eq("id", str(fd, "id")).select("id");
  if (error) return error.message;
  if (!data?.length) return "Only the project owner can delete it";
  done();
  redirect("/projects");
}

export async function addMember(fd: FormData) {
  await requireMe();
  const { error } = await db().from("project_members").insert({ project_id: str(fd, "project_id"), employee_id: str(fd, "employee_id") });
  if (error) return error.code === "23505" ? "Already a member" : "You can't add this person";
  done();
}

// owner removes anyone; a member removes themselves (leave)
export async function removeMember(fd: FormData) {
  const me = await requireMe();
  const project = str(fd, "project_id");
  const { error } = await db().from("project_members").delete().eq("project_id", project).eq("employee_id", str(fd, "employee_id"));
  if (error) return error.message;
  done();
  if (str(fd, "employee_id") === me.id) redirect("/projects");
}

export async function addTask(fd: FormData) {
  const me = await requireMe();
  const title = str(fd, "title");
  if (!title) return "Write the task first";
  const { error } = await db().from("tasks").insert({
    project_id: str(fd, "project_id"), parent_id: str(fd, "parent_id"), title, created_by: me.id,
    status: status(fd.get("status")), priority: priority(fd.get("priority")),
    assignee_id: str(fd, "assignee_id"), due_on: str(fd, "due_on"),
  });
  if (error) return error.message;
  done();
}

export async function updateTask(fd: FormData) {
  await requireMe();
  const title = str(fd, "title");
  if (!title) return "The task needs a title";
  const { data, error } = await db().from("tasks").update({
    title, description: str(fd, "description"),
    status: status(fd.get("status")), priority: priority(fd.get("priority")),
    assignee_id: str(fd, "assignee_id"), due_on: str(fd, "due_on"),
  }).eq("id", str(fd, "id")).select("id");
  if (error) return error.message;
  if (!data?.length) return "This task is no longer on the board";
  done();
}

// board drag and drop (position = new place in the column), subtask checkbox (status only)
export async function moveTask(id: string, to: string, position?: unknown) {
  await requireMe();
  if (!isStatusKey(to)) return "Unknown column";
  const at = typeof position === "number" && Number.isFinite(position) ? { position } : {};
  const { data, error } = await db().from("tasks").update({ status: to, ...at }).eq("id", id).select("id");
  if (error) return error.message;
  if (!data?.length) return "This task is no longer on the board";
  done();
}

export async function deleteTask(fd: FormData) {
  await requireMe();
  const { data, error } = await db().from("tasks").delete().eq("id", str(fd, "id")).select("project_id, parent_id");
  if (error) return error.message;
  if (!data?.length) return "Only the task's creator or the project owner can delete it";
  done();
  redirect(`/projects/${data[0].project_id}${data[0].parent_id ? `?task=${data[0].parent_id}` : ""}`);
}

export async function addComment(fd: FormData) {
  const me = await requireMe();
  const body = str(fd, "body");
  const attachment_path = str(fd, "attachment_path"); // uploaded by AttachInput; RLS: own folder only
  if (!body && !attachment_path) return "Write a comment or attach a file";
  const { error } = await db().from("task_comments").insert({ task_id: str(fd, "task_id"), author_id: me.id, body, attachment_path });
  if (error) return error.message;
  done();
}

export async function deleteComment(fd: FormData) {
  await requireMe();
  const { data, error } = await db().from("task_comments").delete().eq("id", str(fd, "id")).select("id");
  if (error) return error.message;
  if (!data?.length) return "Only the author can delete a comment";
  done();
}
