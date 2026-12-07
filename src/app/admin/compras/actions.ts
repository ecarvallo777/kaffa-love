"use server";

import { redirect } from "next/navigation";
import { refresh, updateTag } from "next/cache";
import { requireStaff } from "@/lib/auth";
import type { ActionResult } from "@/components/admin/action-form";
import { applyPurchase, getPurchase, markPurchaseExpense, removePurchase, setPurchaseStatus, syncDriveInvoices, type ApplyLine } from "@/lib/purchases";
import { CATEGORIES, relabelPurchaseEntries, type Category } from "@/lib/expense-ledger";
import { studyMarket, studyProduct, STUDY_TYPES } from "@/lib/pricing";
import { markF29, periodLabel, rememberSupplierKind, setDocKind, setPpmPct, syncRcv, type DocKind } from "@/lib/sii";

export async function syncNow(): Promise<ActionResult> {
  await requireStaff(["admin"]);
  try {
    const r = await syncDriveInvoices(2);
    if (!r.configured) return { error: "Falta configurar la conexión con Google Drive o la clave de Claude." };
    refresh();
    if (!r.read) return { ok: "No hay facturas nuevas en la carpeta." };
    return { ok: `Se leyeron ${r.read} factura(s).${r.waiting ? ` Quedan ${r.waiting}: vuelve a revisar en un momento.` : ""}` };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function confirmPurchase(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const staff = await requireStaff(["admin"]);
  const id = String(form.get("id") ?? "");
  let lines: ApplyLine[];
  try {
    lines = JSON.parse(String(form.get("lines") ?? "[]")) as ApplyLine[];
  } catch {
    return { error: "No se pudo leer la revisión." };
  }
  try {
    await applyPurchase(id, lines, staff, { costOnly: form.get("soloCosto") === "1" });
    // El proveedor queda como mercadería para el cruce con el SII
    const p = await getPurchase(id);
    await rememberSupplierKind(p?.supplierRut, { kind: "mercaderia" }).catch(() => {});
  } catch (e) {
    refresh();
    return { error: (e as Error).message };
  }
  updateTag("catalog");
  redirect(`/admin/compras?aplicada=${form.get("soloCosto") === "1" ? "costo" : "stock"}`);
}

export async function discardPurchase(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  await requireStaff(["admin"]);
  try {
    await setPurchaseStatus(String(form.get("id") ?? ""), "descartada");
  } catch (e) {
    return { error: (e as Error).message };
  }
  redirect("/admin/compras");
}

/** Olvida la lectura para que la factura se vuelva a leer desde Drive */
export async function retryPurchase(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  await requireStaff(["admin"]);
  const p = await getPurchase(String(form.get("id") ?? ""));
  if (!p || p.status === "aplicada") return { error: "Esta factura ya se aplicó." };
  await removePurchase(p.id);
  return syncNow();
}

/** Precio sugerido para un producto nuevo de la factura: estudio de mercado con su costo (tarda 1 a 2 minutos) */
export async function suggestNewProductPrice(input: { name: string; type: "cafe" | "accesorio"; costClp: number }) {
  await requireStaff(["admin"]);
  if (!input.name?.trim() || !(input.costClp > 0)) return { error: "Falta el nombre o el costo del producto." };
  if (!STUDY_TYPES.includes(input.type)) return { error: "Solo se sugiere precio para accesorios." };
  try {
    const r = await studyMarket({ name: input.name.trim(), type: input.type, costClp: Math.round(input.costClp) });
    return { ok: true as const, ...r };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Precio sugerido para un accesorio que ya existe y nunca se ha analizado, con el costo de esta factura. Queda en Admin → Precios. */
export async function suggestExistingProductPrice(input: { productId: string; costClp: number }) {
  await requireStaff(["admin"]);
  if (!(input.costClp > 0)) return { error: "Falta el costo del producto." };
  try {
    const s = await studyProduct(input.productId, Math.round(input.costClp));
    if (s.status !== "listo") return { error: s.error ?? "No se pudo estudiar." };
    return {
      ok: true as const,
      suggestedPriceClp: s.suggestedPriceClp!,
      floorPriceClp: s.floorPriceClp!,
      summary: s.summary ?? "",
      references: s.references ?? [],
    };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/* ---------- SII: Registro de Compras y Ventas y F29 ---------- */

export async function syncSiiNow(): Promise<ActionResult> {
  await requireStaff(["admin"]);
  try {
    const r = await syncRcv();
    if (!r.configured) return { error: "Falta configurar el certificado digital del SII (SII_CERT_BASE64, SII_CERT_PASSWORD y SII_RUT_EMPRESA)." };
    refresh();
    return { ok: `Listo: se leyó el RCV de ${r.periods.map((p) => periodLabel(p)).join(" y ")} (${r.docs} documento(s) de compra).` };
  } catch (e) {
    refresh();
    return { error: `No se pudo leer el SII: ${(e as Error).message}` };
  }
}

const money = (v: FormDataEntryValue | null) => {
  const s = String(v ?? "").replace(/[.$\s]/g, "");
  if (!s) return null;
  const n = Number(s);
  return Number.isInteger(n) && n >= 0 ? n : NaN;
};

export async function markF29Presented(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const staff = await requireStaff(["admin"]);
  const period = String(form.get("period") ?? "");
  const presentedAt = String(form.get("presentedAt") ?? "");
  if (!/^\d{4}-\d{2}$/.test(period)) return { error: "Período no válido." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(presentedAt)) return { error: "Indica la fecha en que se presentó." };
  const amountClp = money(form.get("amountClp"));
  const remanenteClp = money(form.get("remanenteClp"));
  if (Number.isNaN(amountClp) || Number.isNaN(remanenteClp)) return { error: "Los montos deben ser números enteros, sin decimales." };
  const folio = String(form.get("folio") ?? "").trim() || null;
  await markF29(period, { presentedAt, folio, amountClp, remanenteClp, by: staff.email, markedAt: new Date().toISOString() });
  refresh();
  return { ok: `F29 de ${periodLabel(period)} marcado como presentado.` };
}

export async function unmarkF29(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  await requireStaff(["admin"]);
  const period = String(form.get("period") ?? "");
  if (!/^\d{4}-\d{2}$/.test(period)) return { error: "Período no válido." };
  await markF29(period, null);
  refresh();
  return { ok: `El F29 de ${periodLabel(period)} volvió a pendiente.` };
}

export async function savePpm(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  await requireStaff(["admin"]);
  const raw = String(form.get("ppmPct") ?? "").replace(",", ".").replace("%", "").trim();
  const pct = raw ? Number(raw) : null;
  if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 10)) return { error: "La tasa de PPM no es válida (ej.: 0,25)." };
  await setPpmPct(pct);
  refresh();
  return { ok: pct === null ? "Tasa de PPM borrada." : `Tasa de PPM: ${String(pct).replace(".", ",")} %.` };
}

/* ---------- Mercadería o gasto ---------- */

/** Categorías de gasto que puede tener una factura que no es mercadería */
const EXPENSE_CATEGORIES = CATEGORIES.filter((c) => c !== "Mercadería" && c !== "No es gasto" && c !== "Por clasificar");
const isExpenseCategory = (c: string): c is Category => (EXPENSE_CATEGORIES as string[]).includes(c);

/** Factura de Compras que no es mercadería: se registra como gasto, sin tocar stock ni costos */
export async function markExpense(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const staff = await requireStaff(["admin"]);
  const id = String(form.get("id") ?? "");
  const category = String(form.get("category") ?? "");
  if (!isExpenseCategory(category)) return { error: "Elige la categoría del gasto." };
  try {
    const p = await markPurchaseExpense(id, category, staff.email);
    await rememberSupplierKind(p.supplierRut, { kind: "gasto", category });
    await relabelPurchaseEntries(id, category);
  } catch (e) {
    return { error: (e as Error).message };
  }
  refresh();
  return { ok: `Registrada como gasto (${category}). No se tocó el stock ni los costos.` };
}

/** Una factura registrada como gasto vuelve a quedar por revisar */
export async function reopenPurchase(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  await requireStaff(["admin"]);
  const id = String(form.get("id") ?? "");
  try {
    await setPurchaseStatus(id, "pendiente");
    await relabelPurchaseEntries(id, "Mercadería");
  } catch (e) {
    return { error: (e as Error).message };
  }
  refresh();
  return { ok: "La factura volvió a quedar por revisar." };
}

/** Clasifica una factura del RCV como mercadería o gasto (y, si se pide, a todo su proveedor) */
export async function classifySiiDoc(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  await requireStaff(["admin"]);
  const rut = String(form.get("rut") ?? "");
  const tipo = Number(form.get("tipo"));
  const folio = String(form.get("folio") ?? "");
  const value = String(form.get("kind") ?? "");
  if (!rut || !Number.isInteger(tipo) || !folio) return { error: "Falta el documento." };
  let kind: DocKind;
  if (value === "mercaderia") kind = { kind: "mercaderia" };
  else if (value.startsWith("gasto:") && isExpenseCategory(value.slice(6))) kind = { kind: "gasto", category: value.slice(6) };
  else return { error: "Elige si es mercadería o un gasto." };
  const remember = form.get("remember") === "1";
  await setDocKind({ rut, tipo, folio }, kind, remember);
  refresh();
  return { ok: remember ? "Guardado para todas las facturas de este proveedor." : "Guardado para esta factura." };
}
