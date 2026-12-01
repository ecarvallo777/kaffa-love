"use server";

import { refresh } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { setMessageStatus, type MessageStatus } from "@/lib/suggested-messages";

/** Marca el mensaje como enviado (con el texto final) o descartado */
export async function setMessageStatusAction(id: string, status: MessageStatus, text?: string) {
  const staff = await requireStaff(["admin"]);
  if (!["enviado", "descartado", "pendiente"].includes(status)) return { error: "Acción no válida." };
  try {
    await setMessageStatus(id, status, staff.email, text);
  } catch (e) {
    return { error: (e as Error).message };
  }
  refresh();
  return { ok: true as const };
}
