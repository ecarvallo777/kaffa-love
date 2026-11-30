"use server";

import { logEvent } from "@/lib/events";
import { submitReviews, verifyReviewToken, type ReviewInput } from "@/lib/reviews";

export type ReviewResult = { ok: true; count: number } | { ok: false; error: string };

export async function submitReviewsAction(orderId: string, token: string, displayName: string, entries: ReviewInput[]): Promise<ReviewResult> {
  if (!verifyReviewToken(orderId, token)) return { ok: false, error: "El enlace no es válido. Ábrelo de nuevo desde el correo." };
  try {
    const clean = (Array.isArray(entries) ? entries : []).slice(0, 30).map((e) => ({
      productId: String(e.productId),
      rating: Number(e.rating),
      comment: String(e.comment ?? ""),
    }));
    const count = await submitReviews(orderId, String(displayName ?? ""), clean);
    await logEvent("resena_enviada", "order", orderId, { productos: count });
    return { ok: true, count };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
