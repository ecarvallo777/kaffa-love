import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { PAID_STATUSES } from "@/lib/admin-data";
import { getProductCosts } from "@/lib/costs";
import { getSettings, shippingQuote } from "@/lib/settings";
import { commissionPct, makeCostResolver } from "@/lib/profit";
import { parcelItems, parcelSize } from "@/lib/shipping";

/*
 * Utilidad de cada pedido (Admin → Pedidos), con el mismo criterio que src/lib/profit.ts:
 *   productos cobrados (con IVA, ya con descuentos) − IVA − costo neto de los productos
 *   − comisión de Mercado Pago (sobre el total cobrado)
 *   − despacho que pagó la tienda (envío gratis: la tarifa de Blue Express a esa comuna, con la talla de la caja)
 * El despacho cobrado al cliente se traspasa a Blue Express (no suma ni resta).
 * No incluye embalaje, publicidad ni los gastos de la jornada en las ventas de feria.
 */

export type ProfitOrder = {
  id: string;
  channel: string;
  status: string;
  delivery: string;
  total_clp: number;
  shipping_clp: number;
  shipping_address: { region?: string; commune?: string } | null;
  /** null = pagado por transferencia (sin comisión); undefined = no consultado */
  mp_payment_id?: string | null;
  order_items: { product_id: string; unit_price_clp: number; quantity: number }[];
};

export type OrderProfit = {
  profit: number;
  /** Sobre la venta neta de productos */
  margin: number | null;
  /** Productos cobrados, con IVA y descuentos */
  gross: number;
  iva: number;
  net: number;
  productCost: number;
  commission: number;
  /** Despacho gratis que pagó la tienda */
  shippingPaid: number;
  /** Algún producto sin costo ingresado (se contó como 0) */
  missingCost: boolean;
};

export async function getOrderProfits(orders: ProfitOrder[]): Promise<Map<string, OrderProfit>> {
  const out = new Map<string, OrderProfit>();
  const paid = orders.filter((o) => PAID_STATUSES.includes(o.status));
  if (!paid.length) return out;

  const db = createAdminClient();
  const [costs, settings, { data: bundleItems, error: bErr }] = await Promise.all([
    getProductCosts(),
    getSettings(),
    db.from("bundle_items").select("bundle_id, product_id, quantity"),
  ]);
  if (bErr) throw new Error(bErr.message);
  const costOf = makeCostResolver(costs, bundleItems ?? []);

  // Medidas de los productos de los pedidos con envío gratis (para la talla de la caja)
  const free = paid.filter((o) => o.delivery === "despacho" && o.shipping_clp === 0 && o.shipping_address?.region);
  const ids = new Set(free.flatMap((o) => o.order_items.map((i) => i.product_id)));
  for (const b of bundleItems ?? []) if (ids.has(b.bundle_id)) ids.add(b.product_id);
  const { data: dims, error: pErr } = ids.size
    ? await db.from("products").select("id, type, weight_g, length_cm, width_cm, height_cm").in("id", [...ids])
    : { data: [], error: null };
  if (pErr) throw new Error(pErr.message);

  for (const o of paid) {
    const gross = o.order_items.reduce((s, i) => s + i.unit_price_clp * i.quantity, 0);
    const net = gross - (gross * settings.ivaPct) / (100 + settings.ivaPct);
    let productCost = 0;
    let missingCost = false;
    for (const i of o.order_items) {
      const c = costOf(i.product_id);
      if (c === null) missingCost = true;
      else productCost += c * i.quantity;
    }
    const commission = (o.total_clp * commissionPct(o, settings)) / 100;

    let shippingPaid = 0;
    if (free.includes(o)) {
      const size = parcelSize(
        parcelItems(o.order_items.map((i) => ({ productId: i.product_id, qty: i.quantity })), dims ?? [], bundleItems ?? []),
        settings.boxes,
      );
      shippingPaid = shippingQuote({ ...settings, freeShippingFromClp: null }, o.shipping_address!.region!, o.shipping_address!.commune ?? "", 0, size)?.priceClp ?? 0;
    }

    const profit = net - productCost - commission - shippingPaid;
    out.set(o.id, {
      profit: Math.round(profit),
      margin: net > 0 ? profit / net : null,
      gross,
      iva: Math.round(gross - net),
      net: Math.round(net),
      productCost: Math.round(productCost),
      commission: Math.round(commission),
      shippingPaid,
      missingCost,
    });
  }
  return out;
}
