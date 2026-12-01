import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { logEvent } from "@/lib/events";
import { refreshCatalog } from "@/lib/catalog-revalidate";
import { addSuggestedMessage } from "@/lib/suggested-messages";
import { clp } from "@/lib/catalog-utils";
import type { Grind } from "@/lib/catalog-types";

/*
 * «Agregar productos (cobro aparte)» desde un pedido del admin: crea un pedido vinculado con los
 * productos nuevos (precio que elija la tienda, por ejemplo el de una promo), su propio enlace de
 * pago (la página del pedido, con «Ir a pagar») y una reserva de stock de varias horas. Si el
 * cliente no paga, vence solo y el stock vuelve; si se cancela, no se le avisa (nunca lo inició).
 * El mensaje con el enlace queda en Admin → Mensajes para enviarlo por WhatsApp.
 */

export type LinkedLine = { productId: string; qty: number; unitPriceClp: number; grind: Grind | null };

const GRINDS: Grind[] = ["grano", "fina", "media", "gruesa"];
const label = (n: number) => `#${String(n).padStart(5, "0")}`;

export async function createLinkedOrder(input: { baseOrderId: string; lines: LinkedLine[]; shippingClp: number; hours: number; note: string; by: string }) {
  const db = createAdminClient();
  const { data: base } = await db
    .from("orders")
    .select("id, number, channel, status, customer_id, delivery, shipping_address, pickup_location_id, customers (name)")
    .eq("id", input.baseOrderId)
    .single();
  if (!base || base.channel !== "online" || !base.customer_id) throw new Error("Solo se puede con pedidos online de un cliente.");
  if (["cancelado", "expirado", "rechazado"].includes(base.status)) throw new Error("Ese pedido ya no está vigente.");
  if (!input.lines.length) throw new Error("Agrega al menos un producto.");
  if (!Number.isInteger(input.hours) || input.hours < 1 || input.hours > 168) throw new Error("El plazo para pagar debe ser entre 1 y 168 horas.");
  if (!Number.isInteger(input.shippingClp) || input.shippingClp < 0) throw new Error("Revisa el costo de envío.");

  const ids = [...new Set(input.lines.map((l) => l.productId))];
  const { data: products } = await db.from("products").select("id, name, type, active").in("id", ids);
  const lines = input.lines.map((l) => {
    const p = products?.find((x) => x.id === l.productId);
    if (!p || !p.active) throw new Error("Un producto ya no está disponible.");
    if (!Number.isInteger(l.qty) || l.qty < 1 || l.qty > 50) throw new Error(`Revisa la cantidad de ${p.name}.`);
    if (!Number.isInteger(l.unitPriceClp) || l.unitPriceClp < 0) throw new Error(`Revisa el precio de ${p.name}.`);
    const grind = p.type === "cafe" ? (l.grind && GRINDS.includes(l.grind) ? l.grind : "grano") : null;
    return { ...l, name: p.name as string, grind };
  });
  const subtotal = lines.reduce((s, l) => s + l.unitPriceClp * l.qty, 0);
  if (subtotal + input.shippingClp <= 0) throw new Error("El total debe ser mayor que cero.");

  // Stock antes de crear el pedido (así un faltante no gasta un número de pedido); las promociones se abren en sus productos
  const { data: bundles } = await db.from("bundle_items").select("bundle_id, product_id, quantity").in("bundle_id", ids);
  const needs = new Map<string, number>();
  for (const l of lines) {
    const comps = bundles?.filter((b) => b.bundle_id === l.productId) ?? [];
    if (comps.length) for (const b of comps) needs.set(b.product_id, (needs.get(b.product_id) ?? 0) + b.quantity * l.qty);
    else needs.set(l.productId, (needs.get(l.productId) ?? 0) + l.qty);
  }
  const { data: stock } = await db.from("products").select("id, name, track_stock, stock").in("id", [...needs.keys()]);
  const short = stock?.find((p) => p.track_stock && p.stock < (needs.get(p.id) ?? 0));
  if (short) throw new Error(short.stock > 0 ? `Solo quedan ${short.stock} de ${short.name}.` : `${short.name} está sin stock.`);

  const reservedUntil = new Date(Date.now() + input.hours * 3600_000);
  const sameShipment = input.shippingClp === 0;
  const { data: order, error } = await db
    .from("orders")
    .insert({
      channel: "online",
      status: "pendiente_pago",
      customer_id: base.customer_id,
      delivery: base.delivery,
      shipping_address: base.shipping_address,
      pickup_location_id: base.pickup_location_id,
      subtotal_clp: subtotal,
      shipping_clp: input.shippingClp,
      total_clp: subtotal + input.shippingClp,
      shipping_service: sameShipment
        ? base.delivery === "retiro" ? `Se retira junto con el pedido ${label(base.number)}` : `Va en el mismo despacho del pedido ${label(base.number)}`
        : "Despacho aparte",
      reserved_until: reservedUntil.toISOString(),
    })
    .select("id, number")
    .single();
  if (error) throw new Error(error.message);

  const { error: itemsError } = await db
    .from("order_items")
    .insert(lines.map((l) => ({ order_id: order.id, product_id: l.productId, product_name: l.name, unit_price_clp: l.unitPriceClp, quantity: l.qty, grind: l.grind })));
  if (itemsError) {
    await db.from("orders").delete().eq("id", order.id);
    throw new Error(itemsError.message);
  }
  const { error: stockError } = await db.rpc("reserve_order_stock", { p_order_id: order.id });
  if (stockError) {
    await db.from("orders").delete().eq("id", order.id);
    throw new Error(stockError.message.includes("SIN_STOCK") ? "No hay stock suficiente de uno de los productos." : stockError.message);
  }
  refreshCatalog();

  await logEvent("pedido_creado", "order", order.id, {
    channel: "online",
    total_clp: subtotal + input.shippingClp,
    delivery: base.delivery,
    fuente: "whatsapp",
    origen_pedido: base.id,
    nota: input.note.trim().slice(0, 300) || `Productos agregados al pedido ${label(base.number)}`,
    items: lines.map((l) => ({ qty: l.qty, grind: l.grind, product_id: l.productId })),
    por: input.by,
  });
  await logEvent("cobro_aparte", "order", base.id, { pedido: label(order.number), pedido_id: order.id, total_clp: subtotal + input.shippingClp, por: input.by });

  // Mensaje listo para WhatsApp
  const link = `https://kaffalove.cl/pedido/${order.id}`;
  const first = ((base.customers as unknown as { name: string | null } | null)?.name ?? "").trim().split(/\s+/)[0];
  const nombre = first ? first.charAt(0).toUpperCase() + first.slice(1).toLowerCase() : "";
  const items = lines.map((l) => `${l.qty > 1 ? `${l.qty}× ` : ""}${l.name}`).join(", ");
  const how = sameShipment ? (base.delivery === "retiro" ? " Lo retiras junto con tu pedido." : " Va en el mismo despacho, sin costo de envío.") : ` Incluye ${clp(input.shippingClp)} de envío.`;
  const plazo =
    input.hours >= 24 && input.hours % 24 === 0 ? `${input.hours / 24} ${input.hours === 24 ? "día" : "días"}` : `${input.hours} ${input.hours === 1 ? "hora" : "horas"}`;
  const text = `Hola${nombre ? ` ${nombre}` : ""}, te escribe Kaffa Love ☕ Te dejamos listo para pagar: ${items}, para sumarlo a tu pedido ${label(base.number)}. Total: ${clp(subtotal + input.shippingClp)}.${how}

Puedes pagarlo aquí (el enlace vale ${plazo}): ${link}

¡Saludos! Kaffa Love`;
  await addSuggestedMessage({ customerId: base.customer_id, orderId: order.id, reason: input.note.trim() || `Productos agregados al pedido ${label(base.number)} (cobro aparte ${label(order.number)}).`, text, by: input.by });

  return { orderId: order.id, number: order.number, link, total: subtotal + input.shippingClp };
}

/** Pedidos vinculados (cobros aparte) de un pedido */
export async function linkedOrders(baseOrderId: string) {
  const db = createAdminClient();
  const { data: ev } = await db.from("events").select("entity_id").eq("type", "pedido_creado").eq("data->>origen_pedido", baseOrderId);
  const ids = (ev ?? []).map((e) => e.entity_id).filter((x): x is string => !!x);
  if (!ids.length) return [];
  const { data } = await db.from("orders").select("id, number, status, total_clp, reserved_until").in("id", ids).order("created_at");
  return data ?? [];
}

/** Pedido del que es complemento (si fue armado por la tienda) */
export async function baseOrderOf(orderId: string) {
  const db = createAdminClient();
  const { data: ev } = await db.from("events").select("data").eq("type", "pedido_creado").eq("entity_id", orderId).maybeSingle();
  const baseId = (ev?.data as { origen_pedido?: string } | null)?.origen_pedido;
  if (!baseId) return null;
  const { data } = await db.from("orders").select("id, number").eq("id", baseId).maybeSingle();
  return data;
}
