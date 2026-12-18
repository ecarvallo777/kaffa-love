"use server";

import { refresh, updateTag } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { B2B_STATUS, getB2bConfig, saveB2bConfig, setB2bStatus, type B2bConfig, type B2bStatus } from "@/lib/b2b";
import { logEvent } from "@/lib/events";
import { createOrderFromB2b } from "@/lib/b2b-orders";
import { getB2bClient, sendB2bAccess } from "@/lib/b2b-clients";
import { clp } from "@/lib/catalog-utils";
import type { ActionResult } from "@/components/admin/action-form";

const int = (v: FormDataEntryValue | null) => Math.round(Number(String(v ?? "").replace(/\D/g, "")) || 0);

export async function saveB2bConfigAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const staff = await requireStaff(["admin"]);
  const ids = form.getAll("productId").map(String);
  const prices = ids
    .map((productId) => ({ productId, netKg: int(form.get(`netKg:${productId}`)), netKgVolume: int(form.get(`netKgVolume:${productId}`)) }))
    .filter((p) => p.netKg > 0)
    .map((p) => ({ ...p, netKgVolume: p.netKgVolume > 0 && p.netKgVolume <= p.netKg ? p.netKgVolume : p.netKg }));
  const next: B2bConfig = {
    active: form.get("active") === "on",
    volumeKg: Math.max(1, int(form.get("volumeKg"))),
    freeShippingKg: Math.max(1, int(form.get("freeShippingKg"))),
    prices,
  };
  if (next.active && !prices.length) return { error: "Pon el precio de al menos un café para publicar la página." };
  const prev = await getB2bConfig();
  await saveB2bConfig(next);
  await logEvent("b2b_configurado", "b2b", null, { por: staff.email, activa: next.active, cafes: prices.length, antes: prev.prices, despues: prices });
  updateTag("b2b");
  refresh();
  return { ok: next.active ? "Guardado. La página kaffalove.cl/cafeterias está publicada." : "Guardado. La página está oculta." };
}

export async function setB2bStatusAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const staff = await requireStaff(["admin"]);
  const status = String(form.get("status")) as B2bStatus;
  if (!(status in B2B_STATUS)) return { error: "Estado no válido." };
  try {
    const r = await setB2bStatus(String(form.get("id")), status, staff.email);
    await logEvent("pedido_b2b_estado", "b2b", r.id, { a: status, por: staff.email });
  } catch (e) {
    return { error: (e as Error).message };
  }
  refresh();
  return { ok: `Estado: ${B2B_STATUS[status].label}.` };
}

export async function createB2bOrderAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const staff = await requireStaff(["admin"]);
  const s = (k: string) => String(form.get(k) ?? "");
  try {
    const r = await createOrderFromB2b({
      requestId: s("id"),
      address: form.has("street") ? { street: s("street"), number: s("number"), apartment: s("apartment"), commune: s("commune"), region: s("region") } : null,
      shippingClp: int(form.get("shippingClp")),
      by: staff.email,
    });
    refresh();
    const diff = r.total !== r.expected ? ` Ojo: el total (${clp(r.total)}) es distinto al de la solicitud (${clp(r.expected)}); revisa el despacho.` : "";
    const access =
      r.access === "enviado" ? " Le enviamos el correo para activar su cuenta de cafetería." : r.access === "fallo" ? " No se pudo enviar el correo de su cuenta: usa «Enviar acceso» en Cafeterías aprobadas." : "";
    return { ok: `Pedido #${String(r.number).padStart(5, "0")} creado como pagado por ${clp(r.total)}. Sigue en Admin → Pedidos.${diff}${access}` };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function resendB2bAccessAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const staff = await requireStaff(["admin"]);
  const client = await getB2bClient(String(form.get("customerId")));
  if (!client) return { error: "No se encontró la cafetería." };
  try {
    if (!(await sendB2bAccess(client))) return { error: "No se pudo enviar el correo (revisa Resend)." };
  } catch (e) {
    return { error: (e as Error).message };
  }
  await logEvent("b2b_acceso_enviado", "b2b", client.customerId, { por: staff.email, cafeteria: client.business.name });
  refresh();
  return { ok: `Correo de acceso enviado a ${client.email}.` };
}
