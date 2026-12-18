import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { PAID_STATUSES } from "@/lib/admin-data";
import type { Settings } from "@/lib/settings";
import type { Grind } from "@/lib/catalog-types";

/*
 * Utilidad real de ventas (feria y tienda):
 *   ventas brutas (con IVA, solo productos)
 *   − IVA (ventas × iva / (100 + iva))
 *   = ventas netas
 *   − costo neto de los productos vendidos (promociones: suma de sus productos)
 *   − comisión de Mercado Pago (% sobre lo cobrado, distinto en feria y tienda)
 *   − gastos (los de cada jornada de feria)
 *   = utilidad
 * El despacho cobrado se considera traspaso a Blue Express (no suma ni resta).
 */

export type SaleItem = { product_id: string; product_name: string; unit_price_clp: number; quantity: number; grind: Grind | null };

export type SaleOrder = {
  id: string;
  number: number;
  channel: "online" | "feria";
  status: string;
  delivery: string;
  subtotal_clp: number;
  shipping_clp: number;
  total_clp: number;
  created_at: string;
  paid_at: string | null;
  customer_id: string | null;
  fair_session_id: string | null;
  /** null en un pedido online = pagado por transferencia (venta a cafeterías): sin comisión de Mercado Pago */
  mp_payment_id?: string | null;
  shipping_address: { commune?: string; region?: string } | null;
  order_items: SaleItem[];
};

/** Pedidos pagados (online y feria) creados en un rango */
export async function getPaidOrders(fromIso: string, toIso: string): Promise<SaleOrder[]> {
  const { data, error } = await createAdminClient()
    .from("orders")
    .select(
      "id, number, channel, status, delivery, subtotal_clp, shipping_clp, total_clp, created_at, paid_at, customer_id, fair_session_id, mp_payment_id, shipping_address, order_items (product_id, product_name, unit_price_clp, quantity, grind)",
    )
    .in("status", PAID_STATUSES)
    .gte("created_at", fromIso)
    .lte("created_at", toIso)
    .order("created_at")
    .limit(5000);
  if (error) throw new Error(error.message);
  return data as unknown as SaleOrder[];
}

/** Ids de los pedidos hechos con precio equipo (administradores al costo): no son ventas a clientes */
export async function getStaffOrderIds(orderIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < orderIds.length; i += 200) {
    const { data, error } = await createAdminClient()
      .from("events")
      .select("entity_id")
      .eq("type", "pedido_creado")
      .eq("data->>precio_equipo", "true")
      .in("entity_id", orderIds.slice(i, i + 200));
    if (error) throw new Error(error.message);
    for (const e of data ?? []) if (e.entity_id) out.add(e.entity_id);
  }
  return out;
}

/** Costo neto unitario de un producto; las promociones suman el costo de sus productos */
export function makeCostResolver(costs: Record<string, number>, bundleItems: { bundle_id: string; product_id: string; quantity: number }[]) {
  return (productId: string): number | null => {
    const comps = bundleItems.filter((b) => b.bundle_id === productId);
    if (comps.length) {
      let sum = 0;
      for (const c of comps) {
        const unit = costs[c.product_id];
        if (unit === undefined) return null;
        sum += unit * c.quantity;
      }
      return sum;
    }
    return costs[productId] ?? null;
  };
}

export type ProfitBreakdown = {
  gross: number;
  iva: number;
  net: number;
  productCost: number;
  commission: number;
  expenses: number;
  profit: number;
  /** Utilidad sobre ventas netas */
  margin: number | null;
  units: number;
  orders: number;
  /** Productos vendidos sin costo ingresado (su costo se cuenta como 0) */
  missingCost: string[];
};

/**
 * Comisión de Mercado Pago que pagó un pedido: Point en feria, Checkout Pro online.
 * Un pedido online pagado sin pago de Mercado Pago (mp_payment_id null) se pagó por transferencia: sin comisión.
 * Si el dato no vino en la consulta (undefined) se asume Mercado Pago.
 */
export function commissionPct(o: { channel: string; mp_payment_id?: string | null }, s: Pick<Settings, "mpFeriaPct" | "mpTiendaPct">) {
  if (o.channel === "feria") return s.mpFeriaPct;
  return o.mp_payment_id === null ? 0 : s.mpTiendaPct;
}

export function computeProfit(opts: {
  orders: SaleOrder[];
  settings: Pick<Settings, "ivaPct" | "mpFeriaPct" | "mpTiendaPct">;
  costOf: (productId: string) => number | null;
  expenses?: number;
}): ProfitBreakdown {
  const { orders, settings, costOf } = opts;
  let gross = 0;
  let productCost = 0;
  let commission = 0;
  let units = 0;
  const missing = new Set<string>();

  for (const o of orders) {
    const products = o.order_items.reduce((s, i) => s + i.unit_price_clp * i.quantity, 0);
    gross += products;
    commission += (o.total_clp * commissionPct(o, settings)) / 100;
    for (const i of o.order_items) {
      units += i.quantity;
      const c = costOf(i.product_id);
      if (c === null) missing.add(i.product_name);
      else productCost += c * i.quantity;
    }
  }

  const iva = (gross * settings.ivaPct) / (100 + settings.ivaPct);
  const net = gross - iva;
  const expenses = opts.expenses ?? 0;
  const profit = net - productCost - commission - expenses;
  return {
    gross: Math.round(gross),
    iva: Math.round(iva),
    net: Math.round(net),
    productCost: Math.round(productCost),
    commission: Math.round(commission),
    expenses: Math.round(expenses),
    profit: Math.round(profit),
    margin: net > 0 ? profit / net : null,
    units,
    orders: orders.length,
    missingCost: [...missing].sort(),
  };
}
