import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { readConfigJson, writeConfigJson } from "@/lib/config-store";
import { logEvent } from "@/lib/events";

/*
 * Reserva de stock de los carritos armados desde el admin (Admin → Clientes → «Enviar carrito»).
 * Esos productos ya se le entregaron al cliente, aunque aún no los paga: mientras el enlace del
 * carrito esté vigente (7 días), su stock queda descontado para que la tienda no los venda a otro.
 *
 * Ciclo de una reserva (config/reservas-carritos.json, una por cliente):
 *  - «activa»: el stock está descontado (movimientos de stock «ajuste» con nota).
 *  - Al pagar el cliente: el pedido toma el stock (se devuelve la reserva y el pedido reserva lo
 *    suyo, sin que quede doble) y la reserva pasa a «en_pedido».
 *  - Si el pago se concreta, la reserva termina. Si el pedido vence sin pagar y el enlace sigue
 *    vigente, se vuelve a descontar. Al vencer el enlace sin pago, el stock vuelve a la tienda.
 */

const FILE = "reservas-carritos.json";

type Need = { productId: string; name: string; qty: number };
export type CartHold = {
  customerId: string;
  needs: Need[];
  until: string;
  state: "activa" | "en_pedido";
  orderId?: string;
  by: string;
  createdAt: string;
};
type Holds = Record<string, CartHold>;

const read = () => readConfigJson<Holds>(FILE, {});
const write = (h: Holds) => writeConfigJson(FILE, h);
const fmt = (iso: string) => new Date(iso).toLocaleDateString("es-CL", { timeZone: "America/Santiago", day: "2-digit", month: "2-digit" });

export async function getCartHold(customerId: string) {
  return (await read())[customerId] ?? null;
}

/** Productos (con control de stock) que descuenta un carrito; las promociones descuentan sus productos */
async function needsFor(lines: { productId: string; qty: number }[]): Promise<Need[]> {
  const db = createAdminClient();
  const ids = [...new Set(lines.map((l) => l.productId))];
  const [{ data: products }, { data: bundles }] = await Promise.all([
    db.from("products").select("id, name, type, track_stock").in("id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]),
    db.from("bundle_items").select("bundle_id, product_id, quantity, products:product_id (name, track_stock)").in("bundle_id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]),
  ]);
  const out = new Map<string, Need>();
  const add = (productId: string, name: string, qty: number) => {
    const n = out.get(productId) ?? { productId, name, qty: 0 };
    n.qty += qty;
    out.set(productId, n);
  };
  for (const l of lines) {
    const p = products?.find((x) => x.id === l.productId);
    if (!p) continue;
    if (p.type === "promocion") {
      for (const b of bundles?.filter((x) => x.bundle_id === p.id) ?? []) {
        const comp = b.products as unknown as { name: string; track_stock: boolean } | null;
        if (comp?.track_stock) add(b.product_id, comp.name, b.quantity * l.qty);
      }
    } else if (p.track_stock) add(p.id, p.name, l.qty);
  }
  return [...out.values()];
}

/** Cambia el stock de un producto sin pisar una venta simultánea (reintenta si el stock cambió) */
async function moveStock(productId: string, delta: number, note: string) {
  const db = createAdminClient();
  for (let i = 0; i < 5; i++) {
    const { data: p, error } = await db.from("products").select("stock").eq("id", productId).single();
    if (error || !p) throw new Error("No encontramos el producto.");
    if (p.stock + delta < 0) return false;
    const { data: updated } = await db
      .from("products")
      .update({ stock: p.stock + delta, updated_at: new Date().toISOString() })
      .eq("id", productId)
      .eq("stock", p.stock)
      .select("id");
    if (updated?.length) {
      await db.from("stock_movements").insert({ product_id: productId, delta, reason: "ajuste", note });
      return true;
    }
  }
  throw new Error("El stock cambió varias veces seguidas; intenta de nuevo.");
}

/** Descuenta el stock de la reserva; si falta stock de algo, no descuenta nada */
async function take(needs: Need[], until: string) {
  const done: Need[] = [];
  for (const n of needs) {
    const ok = await moveStock(n.productId, -n.qty, `Reservado: carrito armado para un cliente (vence el ${fmt(until)})`);
    if (!ok) {
      for (const d of done) await moveStock(d.productId, d.qty, "Liberado: no se pudo completar la reserva del carrito");
      throw new Error(`No hay stock suficiente de ${n.name} para reservarlo.`);
    }
    done.push(n);
  }
}

async function giveBack(needs: Need[], why: string) {
  for (const n of needs) await moveStock(n.productId, n.qty, `Liberado: ${why}`);
}

/**
 * Reserva (o actualiza) el stock del carrito de un cliente hasta `until`.
 * Si ya tenía una reserva activa, primero la devuelve y luego descuenta lo nuevo.
 */
export async function holdCart(customerId: string, lines: { productId: string; qty: number }[], until: Date, by: string) {
  const holds = await read();
  const prev = holds[customerId];
  if (prev?.state === "activa") await giveBack(prev.needs, "el carrito del cliente cambió");
  const needs = await needsFor(lines);
  try {
    await take(needs, until.toISOString());
  } catch (e) {
    // No se pudo: si había una reserva anterior, se restaura tal cual
    if (prev?.state === "activa") await take(prev.needs, prev.until).catch(() => delete holds[customerId]);
    else delete holds[customerId];
    await write(holds);
    throw e;
  }
  holds[customerId] = { customerId, needs, until: until.toISOString(), state: "activa", by, createdAt: new Date().toISOString() };
  await write(holds);
  await logEvent("carrito_reservado", "customer", customerId, { productos: needs.map((n) => `${n.qty}× ${n.name}`), hasta: until.toISOString(), por: by });
  return needs;
}

/** Devuelve la reserva a la tienda (botón del admin o carrito vaciado) */
export async function releaseCartHold(customerId: string, why: string) {
  const holds = await read();
  const h = holds[customerId];
  if (!h) return null;
  if (h.state === "activa") await giveBack(h.needs, why);
  delete holds[customerId];
  await write(holds);
  await logEvent("carrito_liberado", "customer", customerId, { motivo: why });
  return h;
}

/** El cliente va a pagar: el pedido toma el stock (se devuelve la reserva justo antes de que el pedido reserve) */
export async function handHoldToOrder(customerId: string, orderId: string) {
  const holds = await read();
  const h = holds[customerId];
  if (!h || h.state !== "activa") return;
  await giveBack(h.needs, "el cliente fue a pagar su carrito (el pedido toma el stock)");
  holds[customerId] = { ...h, state: "en_pedido", orderId };
  await write(holds);
}

/** El pedido se pagó: la reserva terminó */
export async function closeHoldForOrder(orderId: string) {
  const holds = await read();
  const h = Object.values(holds).find((x) => x.state === "en_pedido" && x.orderId === orderId);
  if (!h) return;
  delete holds[h.customerId];
  await write(holds);
  await logEvent("carrito_pagado", "customer", h.customerId, { pedido_id: orderId });
}

/**
 * Tarea periódica: libera las reservas vencidas y vuelve a descontar las de pedidos que no se
 * pagaron mientras el enlace siga vigente.
 */
export async function maintainCartHolds(now = new Date()) {
  const holds = await read();
  if (!Object.keys(holds).length) return { released: 0, restored: 0 };
  const db = createAdminClient();
  let released = 0;
  let restored = 0;
  for (const h of Object.values(holds)) {
    const expired = new Date(h.until) <= now;
    if (h.state === "activa") {
      if (!expired) continue;
      await giveBack(h.needs, "venció el carrito sin pagar");
      delete holds[h.customerId];
      await logEvent("carrito_liberado", "customer", h.customerId, { motivo: "vencido" });
      released++;
      continue;
    }
    const { data: o } = await db.from("orders").select("status").eq("id", h.orderId ?? "").maybeSingle();
    if (o && !["expirado", "cancelado", "rechazado"].includes(o.status)) {
      if (o.status !== "pendiente_pago") delete holds[h.customerId]; // pagado: terminó
      continue;
    }
    // El pedido no se pagó (o no llegó a crearse)
    if (expired) {
      delete holds[h.customerId];
      continue;
    }
    try {
      await take(h.needs, h.until);
      holds[h.customerId] = { ...h, state: "activa", orderId: undefined };
      restored++;
    } catch (e) {
      delete holds[h.customerId];
      await logEvent("carrito_liberado", "customer", h.customerId, { motivo: `no se pudo volver a reservar: ${(e as Error).message}` });
    }
  }
  await write(holds);
  return { released, restored };
}
