"use server";

import { refresh } from "next/cache";
import { requireStaff } from "@/lib/auth";
import type { ActionResult } from "@/components/admin/action-form";
import { addTask, cleanTaskInput, deleteTask, setTaskStatus, updateTask, type TaskStatus } from "@/lib/tasks";

const inputFrom = (form: FormData) =>
  cleanTaskInput({
    title: String(form.get("title") ?? ""),
    notes: String(form.get("notes") ?? ""),
    assignee: String(form.get("assignee") ?? ""),
    due: String(form.get("due") ?? ""),
    priority: form.get("priority") === "alta" ? "alta" : "normal",
    link: String(form.get("link") ?? ""),
  });

export async function createTaskAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const staff = await requireStaff(["admin"], "/admin/tareas");
  const input = inputFrom(form);
  if ("error" in input) return { error: input.error };
  await addTask(input, staff.email);
  refresh();
  return { ok: "Tarea agregada." };
}

export async function updateTaskAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const staff = await requireStaff(["admin"], "/admin/tareas");
  const input = inputFrom(form);
  if ("error" in input) return { error: input.error };
  try {
    await updateTask(String(form.get("id") ?? ""), input, staff.email);
  } catch (e) {
    return { error: (e as Error).message };
  }
  refresh();
  return { ok: "Cambios guardados." };
}

/** Marcar lista, en curso o volver a pendiente (botones de cada tarea) */
export async function setTaskStatusAction(form: FormData) {
  const staff = await requireStaff(["admin"], "/admin/tareas");
  const status = String(form.get("status") ?? "") as TaskStatus;
  if (!["pendiente", "en_curso", "lista"].includes(status)) return;
  try {
    await setTaskStatus(String(form.get("id") ?? ""), status, staff.email);
  } catch {
    // Si alguien la eliminó mientras tanto, basta con refrescar la lista
  }
  refresh();
}

export async function deleteTaskAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const staff = await requireStaff(["admin"], "/admin/tareas");
  await deleteTask(String(form.get("id") ?? ""), staff.email);
  refresh();
  return { ok: "Tarea eliminada." };
}
