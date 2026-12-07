"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireMe } from "@/lib/me";
import { db } from "@/lib/supabase";
import { str } from "@/lib/util";

// Notifications are written by database triggers (projects migrations); RLS: own rows only.

export async function openNotification(fd: FormData) {
  await requireMe();
  await db().from("notifications").update({ read_at: new Date().toISOString() }).eq("id", str(fd, "id")).is("read_at", null);
  revalidatePath("/", "layout");
  const href = str(fd, "href");
  if (href?.startsWith("/") && !href.startsWith("//")) redirect(href); // in-app links only
}

export async function readAllNotifications() {
  await requireMe();
  const { error } = await db().from("notifications").update({ read_at: new Date().toISOString() }).is("read_at", null);
  if (error) return error.message;
  revalidatePath("/", "layout");
}
