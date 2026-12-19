"use server";

import { refresh } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { deleteConversation } from "@/lib/assistant/agent";
import type { ActionResult } from "@/components/admin/action-form";

// Las preguntas van por la ruta ./stream (respuesta en vivo)

export async function deleteConversationAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  await requireStaff(["admin"], "/admin/asistente");
  await deleteConversation(String(form.get("id") ?? ""));
  refresh();
  return { ok: "Conversación eliminada." };
}
