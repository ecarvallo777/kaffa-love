"use server";

import { refresh, updateTag } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { logEvent } from "@/lib/events";
import { moderateReview, replyReview, type ReviewStatus } from "@/lib/reviews";
import type { ActionResult } from "@/components/admin/action-form";

const STATUSES: ReviewStatus[] = ["pendiente", "publicada", "rechazada"];

export async function moderateReviewAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const staff = await requireStaff(["admin"]);
  const id = String(form.get("id") ?? "");
  const status = String(form.get("status") ?? "") as ReviewStatus;
  if (!id || !STATUSES.includes(status)) return { error: "Acción no válida." };
  try {
    await moderateReview(id, status, staff.email);
  } catch (e) {
    return { error: (e as Error).message };
  }
  await logEvent("resena_moderada", "review", id, { estado: status, por: staff.email });
  updateTag("reviews");
  refresh();
  return { ok: status === "publicada" ? "Publicada en la tienda." : status === "rechazada" ? "Rechazada: no se mostrará." : "Vuelve a pendiente." };
}

export async function replyReviewAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const staff = await requireStaff(["admin"]);
  const id = String(form.get("id") ?? "");
  if (!id) return { error: "Acción no válida." };
  try {
    await replyReview(id, String(form.get("reply") ?? ""), staff.email);
  } catch (e) {
    return { error: (e as Error).message };
  }
  await logEvent("resena_respondida", "review", id, { por: staff.email });
  updateTag("reviews");
  refresh();
  return { ok: "Respuesta guardada." };
}
