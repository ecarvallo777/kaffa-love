import "server-only";
import { getPurchases, type Purchase } from "@/lib/purchases";
import { getLedger, monthOf } from "@/lib/expense-ledger";
import { getSiiStore, kindFor, rutBody, type DocKind, type RcvDoc } from "@/lib/sii";

/*
 * Un mes tributario en Admin → Compras: cruza las facturas del RCV del SII con las de Compras
 * (por RUT del proveedor + folio) y con los pagos del mes en el libro de gastos de Mercado Pago.
 * Una factura de Compras pertenece al mes en que el SII la registró; si el SII no la tiene, al mes de su fecha.
 */

const keyOf = (rut: string | null | undefined, folio: string | null | undefined) => {
  const r = rutBody(rut);
  const f = String(folio ?? "").replace(/\D/g, "").replace(/^0+/, "");
  return r && f ? `${r}|${f}` : null;
};

export type SiiMatch = {
  doc: RcvDoc;
  purchase: Purchase | null;
  netDiff: number | null;
  /** null = falta decidir si es mercadería o gasto */
  kind: DocKind | null;
  kindSource: "documento" | "proveedor" | "conocido" | "compras" | null;
};

export async function getTaxMonth(period: string) {
  const [store, purchases, ledger] = await Promise.all([getSiiStore(), getPurchases(), getLedger()]);
  const month = store.months[period];

  // En qué período del SII quedó cada factura (por RUT + folio y, para marketplaces, por folio + neto)
  const siiPeriod = new Map<string, string>();
  for (const [p, m] of Object.entries(store.months))
    for (const d of m.compras) {
      siiPeriod.set(keyOf(d.rut, d.folio)!, p);
      siiPeriod.set(`folio|${String(d.folio).replace(/^0+/, "")}|${d.neto}`, p);
    }

  const live = purchases.filter((p) => p.status !== "descartada");
  const byKey = new Map<string, Purchase>();
  for (const p of live) {
    const k = keyOf(p.supplierRut, p.folio);
    if (k) byKey.set(k, p);
  }

  const folioOf = (f: string | null | undefined) => String(f ?? "").replace(/\D/g, "").replace(/^0+/, "");
  // Facturas de marketplaces (Mercado Libre): el SII muestra el RUT de quien factura y Compras el del vendedor.
  // Si el RUT no calza, basta el mismo folio con el mismo neto
  const byFolioAndNet = (doc: RcvDoc) =>
    live.find((p) => folioOf(p.folio) === folioOf(doc.folio) && p.netTotalClp !== null && Math.abs(p.netTotalClp - doc.neto) <= 2) ?? null;

  // Lo que ya se hizo con otras facturas del mismo proveedor en Compras (la más reciente manda)
  const bySupplier = new Map<string, DocKind>();
  for (const p of [...live].sort((a, b) => (a.appliedAt ?? "").localeCompare(b.appliedAt ?? ""))) {
    const r = rutBody(p.supplierRut);
    if (!r) continue;
    if (p.status === "aplicada") bySupplier.set(r, { kind: "mercaderia" });
    else if (p.status === "gasto") bySupplier.set(r, { kind: "gasto", category: p.expenseCategory ?? "Otros gastos" });
  }

  const sii: SiiMatch[] = (month?.compras ?? []).map((doc) => {
    const purchase = byKey.get(keyOf(doc.rut, doc.folio)!) ?? byFolioAndNet(doc);
    const netDiff = purchase?.netTotalClp != null ? purchase.netTotalClp - doc.neto : null;
    // Lo decidido manda; si no, lo que dice la factura de Compras (aplicada = mercadería, gasto = su categoría)
    const decided = kindFor(doc, store);
    const fromPurchase: DocKind | null =
      purchase?.status === "gasto" ? { kind: "gasto", category: purchase.expenseCategory ?? "Otros gastos" } : purchase && purchase.status !== "error" ? { kind: "mercaderia" } : null;
    return {
      doc,
      purchase,
      netDiff: netDiff !== null && Math.abs(netDiff) > 2 ? netDiff : null,
      kind: decided?.kind ?? fromPurchase ?? bySupplier.get(rutBody(doc.rut)) ?? null,
      kindSource: decided?.source ?? (fromPurchase || bySupplier.has(rutBody(doc.rut)) ? "compras" : null),
    };
  });

  const inPeriod = (p: Purchase) => {
    const k = keyOf(p.supplierRut, p.folio);
    const f = String(p.folio ?? "").replace(/\D/g, "").replace(/^0+/, "");
    const sp = (k ? siiPeriod.get(k) : undefined) ?? (f && p.netTotalClp !== null ? siiPeriod.get(`folio|${f}|${p.netTotalClp}`) : undefined);
    return sp ? sp === period : (p.date ?? p.detectedAt).slice(0, 7) === period;
  };
  const monthPurchases = live.filter(inPeriod);
  const matched = new Set(sii.map((m) => m.purchase?.id).filter(Boolean));
  const notInSii = monthPurchases.filter((p) => !matched.has(p.id));

  // Pagos del mes que no son "No es gasto" (lo que salió de la cuenta de Mercado Pago)
  const payments = ledger.entries.filter((e) => monthOf(e.date) === period && e.category !== "No es gasto");
  const paidClp = payments.reduce((s, e) => s + e.amountClp, 0);
  const byCategory = new Map<string, number>();
  for (const e of payments) byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + e.amountClp);

  return {
    period,
    synced: !!month,
    syncedAt: month?.syncedAt ?? null,
    sii,
    pendientes: month?.pendientes ?? [],
    monthPurchases,
    notInSii,
    invoicedTotal: (month?.compras ?? []).reduce((s, d) => s + (d.tipo === 61 ? -d.total : d.total), 0),
    paidClp,
    paidByCategory: [...byCategory].sort((a, b) => b[1] - a[1]),
  };
}

/** Meses con datos (RCV leído o facturas en Compras), del más reciente al más antiguo */
export async function taxPeriods(extra: string[] = []) {
  const [store, purchases] = await Promise.all([getSiiStore(), getPurchases()]);
  const set = new Set<string>([...Object.keys(store.months), ...extra]);
  for (const p of purchases) if (p.status !== "descartada") set.add((p.date ?? p.detectedAt).slice(0, 7));
  return [...set].filter((p) => /^\d{4}-\d{2}$/.test(p)).sort().reverse();
}
