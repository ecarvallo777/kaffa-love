"use server";

import { refresh } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { logEvent } from "@/lib/events";
import { getOrder, notifyStatusChange } from "@/lib/orders";
import { refreshCatalog } from "@/lib/catalog-revalidate";
import { createLinkedOrder, type LinkedLine } from "@/lib/linked-orders";
import { SOURCE_OPTIONS, sourceName } from "@/lib/source";
import type { ActionResult } from "@/components/admin/action-form";
import { readLabelsPdf } from "@/lib/bluex/etiquetas";

/** Cambios de estado permitidos para pedidos online */
const NEXT: Record<string, string[]> = {
  pagado: ["en_preparacion", "despachado", "listo_retiro", "cancelado"],
  en_preparacion: ["despachado", "listo_retiro", "cancelado"],
  despachado: ["entregado"],
  listo_retiro: ["entregado", "cancelado"],
  pendiente_pago: ["cancelado"],
};

export async function changeOrderStatus(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const staff = await requireStaff(["admin"]);
  const orderId = String(form.get("orderId"));
  const status = String(form.get("status"));
  const tracking = String(form.get("tracking") ?? "").trim();

  const order = await getOrder(orderId);
  if (!order) return { error: "Pedido no encontrado." };
  if (!NEXT[order.status]?.includes(status)) return { error: "Ese cambio de estado no está permitido." };
  if (status === "despachado" && order.delivery !== "despacho") return { error: "Este pedido es para retiro." };
  if (status === "listo_retiro" && order.delivery !== "retiro") return { error: "Este pedido es para despacho." };

  const db = createAdminClient();

  if (status === "cancelado") {
    // Devuelve el stock reservado o vendido (es seguro llamarlo más de una vez)
    const { error } = await db.rpc("release_order_stock", { p_order_id: orderId });
    if (error) return { error: `No se pudo devolver el stock: ${error.message}` };
    refreshCatalog();
  }

  const { error } = await db
    .from("orders")
    .update({
      status,
      updated_at: new Date().toISOString(),
      ...(status === "despachado" && tracking ? { tracking_number: tracking } : {}),
      ...(status === "cancelado" ? { reserved_until: null } : {}),
    })
    .eq("id", orderId)
    .eq("status", order.status);
  if (error) return { error: error.message };

  await logEvent(status === "cancelado" ? "pedido_cancelado" : "estado_cambiado", "order", orderId, {
    de: order.status,
    a: status,
    por: staff.email,
    ...(tracking ? { tracking } : {}),
  });
  if (["en_preparacion", "despachado", "listo_retiro", "entregado"].includes(status)) {
    await notifyStatusChange({ ...order, tracking_number: tracking || order.tracking_number }, status);
  }

  refresh();
  const paidAndCancelled = status === "cancelado" && order.status !== "pendiente_pago";
  return {
    ok: paidAndCancelled
      ? "Pedido cancelado y stock devuelto. Recuerda hacer la devolución del dinero desde Mercado Pago."
      : "Estado actualizado.",
  };
}

export async function saveTracking(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const staff = await requireStaff(["admin"]);
  const orderId = String(form.get("orderId"));
  const tracking = String(form.get("tracking") ?? "").trim();
  const { error } = await createAdminClient().from("orders").update({ tracking_number: tracking || null, updated_at: new Date().toISOString() }).eq("id", orderId);
  if (error) return { error: error.message };
  await logEvent("estado_cambiado", "order", orderId, { tracking, por: staff.email });
  refresh();
  return { ok: "Número de seguimiento guardado." };
}

/**
 * Corrige el canal de llegada de un pedido (por ejemplo, alguien tocó el anuncio en Instagram y
 * compró después desde otro navegador). Reportes y el seguimiento de la campaña leen este dato.
 */
export async function setOrderSourceAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const staff = await requireStaff(["admin"]);
  const orderId = String(form.get("orderId") ?? "");
  const fuente = String(form.get("fuente") ?? "");
  if (!SOURCE_OPTIONS.includes(fuente)) return { error: "Elige un canal." };
  const db = createAdminClient();
  const { data: ev } = await db.from("events").select("id, data").eq("type", "pedido_creado").eq("entity_id", orderId).maybeSingle();
  if (!ev) return { error: "Este pedido no tiene registro de creación." };
  const before = (ev.data as { fuente?: string } | null)?.fuente ?? "directo";
  if (before === fuente) return { ok: "Ya tenía ese canal." };
  const { error } = await db.from("events").update({ data: { ...(ev.data as object), fuente } }).eq("id", ev.id);
  if (error) return { error: error.message };
  await logEvent("fuente_corregida", "order", orderId, { de: before, a: fuente, por: staff.email });
  refresh();
  return { ok: `Canal cambiado a «${sourceName(fuente)}».` };
}

/** «Agregar productos (cobro aparte)»: pedido vinculado con su propio enlace de pago */
export async function addLinkedOrderAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const staff = await requireStaff(["admin"]);
  let lines: LinkedLine[];
  try {
    lines = (JSON.parse(String(form.get("lines") ?? "[]")) as LinkedLine[]).map((l) => ({
      productId: String(l.productId),
      qty: Number(l.qty),
      unitPriceClp: Number(l.unitPriceClp),
      grind: (l.grind ?? null) as LinkedLine["grind"],
    }));
  } catch {
    return { error: "No se pudieron leer los productos." };
  }
  const num = (k: string) => Number(String(form.get(k) ?? "0").replace(/[.$\s]/g, "") || 0);
  try {
    const r = await createLinkedOrder({
      baseOrderId: String(form.get("orderId") ?? ""),
      lines: lines.filter((l) => l.productId),
      shippingClp: num("shipping"),
      hours: num("hours"),
      note: String(form.get("note") ?? ""),
      by: staff.email,
    });
    refresh();
    return { ok: `Listo: pedido #${String(r.number).padStart(5, "0")} por $${r.total.toLocaleString("es-CL")}. El mensaje con el enlace de pago te espera en Admin → Mensajes.` };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/* ---------- Blue Express: etiquetas y despacho en lote ---------- */

/** Lee el PDF de etiquetas de Blue Express y guarda el número de seguimiento en cada pedido (sin avisar al cliente) */
export async function uploadBxLabels(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const staff = await requireStaff(["admin"]);
  const file = form.get("pdf");
  if (!(file instanceof File) || !file.size) return { error: "Elige el PDF de etiquetas de Blue Express." };
  try {
    const { matches } = await readLabelsPdf(Buffer.from(await file.arrayBuffer()), staff.email);
    refresh();
    const saved = matches.filter((m) => m.result === "guardado");
    const issues = matches.filter((m) => m.result !== "guardado" && m.result !== "ya_estaba");
    const lines = [
      saved.length ? `Seguimiento guardado en ${saved.map((m) => `${m.label} (${m.tracking})`).join(", ")}.` : "No se guardó ningún número nuevo.",
      ...issues.map((m) => `${m.label}: ${m.note}`),
    ];
    return issues.length && !saved.length ? { error: lines.join(" ") } : { ok: lines.join(" ") };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Pasa a «Despachado» los pedidos con despacho que ya tienen número de seguimiento y avisa a cada cliente */
export async function dispatchWithTracking(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  await requireStaff(["admin"]);
  const ids = String(form.get("ids") ?? "").split(",").filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  if (!ids.length) return { error: "No hay pedidos para despachar." };
  const done: string[] = [];
  const failed: string[] = [];
  for (const id of ids) {
    const order = await getOrder(id);
    if (!order?.tracking_number) continue;
    const fd = new FormData();
    fd.set("orderId", id);
    fd.set("status", "despachado");
    fd.set("tracking", order.tracking_number);
    const r = await changeOrderStatus(null, fd);
    (r?.error ? failed : done).push(`#${String(order.number).padStart(5, "0")}${r?.error ? ` (${r.error})` : ""}`);
  }
  refresh();
  if (!done.length) return { error: `No se pudo despachar: ${failed.join(", ")}` };
  return { ok: `Despachados y avisados: ${done.join(", ")}.${failed.length ? ` Con error: ${failed.join(", ")}.` : ""}` };
}
