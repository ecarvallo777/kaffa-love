"use server";

import { refresh } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { askAssistant, deleteConversation } from "@/lib/assistant/agent";
import type { ActionResult } from "@/components/admin/action-form";

/** Envía una pregunta; devuelve el id de la conversación (nueva o la misma) */
export async function askAction(conversationId: string | null, question: string): Promise<{ id: string } | { error: string }> {
  const staff = await requireStaff(["admin"], "/admin/asistente");
  if (!question.trim()) return { error: "Escribe tu pregunta." };
  try {
    const id = await askAssistant(conversationId, question, { email: staff.email, name: staff.name });
    return { id };
  } catch (e) {
    console.error("[asistente]", e);
    return { error: "No pude responder ahora. Intenta de nuevo en un momento." };
  }
}

export async function deleteConversationAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  await requireStaff(["admin"], "/admin/asistente");
  await deleteConversation(String(form.get("id") ?? ""));
  refresh();
  return { ok: "Conversación eliminada." };
}
