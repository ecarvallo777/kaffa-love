import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { b2bLabel, getB2bRequests, linkB2bOrder } from "@/lib/b2b";
import { getProductCosts, setProductCost } from "@/lib/costs";
import { logEvent } from "@/lib/events";
import { getSettings } from "@/lib/settings";
import { REGIONES } from "@/lib/chile";
import { sendB2bAccess, upsertB2bClient } from "@/lib/b2b-clients";

/*
 * «Crear pedido» de una solicitud de cafetería (Admin → Cafeterías), cuando llega la transferencia.
 * Crea un pedido online YA PAGADO, igual a los de la tienda: aparece en Admin → Pedidos con su utilidad,
 * entra en la carga masiva de Blue Express y recibe el correo de despacho con el seguimiento.
 *  - Sin pago de Mercado Pago (mp_payment_id null): la utilidad no descuenta comisión (ver commissionPct).
 *  - Los kilos van como productos «<café> 1 kg» ocultos (no se venden en la tienda ni en ferias), creados
 *    la primera vez; su costo es el de la bolsa de la tienda llevado a 1 kg y se actualiza en cada pedido.
 *  - No mueve stock: las bolsas de 1 kg se preparan para cada pedido.
 *  - Canal de llegada «cafeteria» (Reportes → De dónde llegan los clientes).
 */

export const KG_SUFFIX = "-1kg-cafeterias";

type Source = { id: string; name: string; slug: string; type: string; category_id: string | null; origin: string | null; process: string | null; variety: string | null; tasting_notes: string | null; image_urls: string[]; weight_g: number | null };

/** Producto «1 kg» de un café de la tienda: lo busca o lo crea (oculto), y deja su costo al día */
async function kgProductFor(src: Source, priceClp: number, costs: Record<string, number>) {
  const db = createAdminClient();
  const slug = `${src.slug}${KG_SUFFIX}`;
  let { data: p } = await db.from("products").select("id, name").eq("slug", slug).maybeSingle();
  if (!p) {
    const i = src.name.lastIndexOf(", ");
    const name = i > 0 ? `${src.name.slice(0, i)} 1 kg${src.name.slice(i)}` : `${src.name} 1 kg`;
    const { data, error } = await db
      .from("products")
      .insert({
        name,
        slug,
        type: "cafe",
        category_id: src.category_id,
        description: "Bolsa de 1 kg para cafeterías (venta por transferencia con factura). No se vende en la tienda.",
        origin: src.origin,
        process: src.process,
        variety: src.variety,
        tasting_notes: src.tasting_notes,
        image_urls: src.image_urls,
        price_clp: priceClp,
        track_stock: false,
        stock: 0,
        weight_g: 1000,
        length_cm: 28,
        width_cm: 18,
        height_cm: 9,
        visible_online: false,
        active: false,
      })
      .select("id, name")
      .single();
    if (error) throw new Error(`No se pudo crear el producto de 1 kg: ${error.message}`);
    p = data;
  }
  const bagCost = costs[src.id];
  if (bagCost && src.weight_g) await setProductCost(p.id, Math.round((bagCost * 1000) / src.weight_g));
  return p as { id: string; name: string };
}

export type B2bOrderAddress = { street: string; number: string; apartment: string; commune: string; region: string };

export async function createOrderFromB2b(input: { requestId: string; address: B2bOrderAddress | null; shippingClp: number; by: string }) {
  const req = (await getB2bRequests()).find((r) => r.id === input.requestId);
  if (!req) throw new Error("No se encontró la solicitud.");
  if (req.orderId) throw new Error(`Esta solicitud ya tiene el pedido #${String(req.orderNumber).padStart(5, "0")}.`);
  if (req.status === "descartada") throw new Error("La solicitud está descartada.");
  if (!Number.isInteger(input.shippingClp) || input.shippingClp < 0) throw new Error("Revisa el costo de despacho.");

  const db = createAdminClient();
  let shippingAddress: Record<string, string | null> | null = null;
  if (req.delivery === "despacho") {
    const a = input.address;
    if (!a?.street.trim() || !a.number.trim() || !a.commune.trim()) throw new Error("Completa calle, número y comuna del despacho.");
    if (!(REGIONES as readonly string[]).includes(a.region)) throw new Error("Elige la región del despacho.");
    shippingAddress = {
      street: a.street.trim(),
      number: a.number.trim(),
      apartment: a.apartment.trim() || null,
      commune: a.commune.trim(),
      region: a.region,
      // Aparece en la referencia de la etiqueta de Blue Express
      notes: `${req.business.name}${req.notes ? ` · ${req.notes.slice(0, 120)}` : ""}`,
    };
  } else if (!req.pickupId) {
    throw new Error("La solicitud no tiene lugar de retiro.");
  }

  const settings = await getSettings();
  const ids = req.lines.map((l) => l.productId);
  const [{ data: sources, error: sErr }, costs] = await Promise.all([
    db.from("products").select("id, name, slug, type, category_id, origin, process, variety, tasting_notes, image_urls, weight_g").in("id", ids),
    getProductCosts(),
  ]);
  if (sErr) throw new Error(sErr.message);

  // Precio con IVA por kilo (los pedidos de la tienda guardan precios con IVA)
  const withIva = (net: number) => Math.round(net * (1 + settings.ivaPct / 100));
  const items = [];
  for (const l of req.lines) {
    const src = (sources as Source[] | null)?.find((s) => s.id === l.productId);
    if (!src) throw new Error(`El café ${l.name} ya no existe.`);
    const kgProduct = await kgProductFor(src, withIva(l.netKg), costs);
    items.push({ product_id: kgProduct.id, product_name: kgProduct.name, unit_price_clp: withIva(l.netKg), quantity: l.kg, grind: l.grind });
  }
  const subtotal = items.reduce((s, i) => s + i.unit_price_clp * i.quantity, 0);

  // Cliente: la persona de contacto (se identifica por correo, como en la tienda)
  const email = req.contact.email.toLowerCase();
  const { data: existing } = await db.from("customers").select("id").eq("email", email).maybeSingle();
  // Si la envió una cafetería con cuenta, el pedido va a ese cliente aunque haya escrito otro correo
  let customerId = (req.customerId ?? existing?.id) as string | undefined;
  if (!customerId) {
    const { data: created, error } = await db.from("customers").insert({ email, name: req.contact.name, phone: req.contact.phone }).select("id").single();
    if (error) throw new Error(`No se pudo registrar el cliente: ${error.message}`);
    customerId = created.id;
  }

  const now = new Date().toISOString();
  const { data: order, error } = await db
    .from("orders")
    .insert({
      channel: "online",
      status: "pagado",
      customer_id: customerId,
      delivery: req.delivery,
      shipping_address: shippingAddress,
      pickup_location_id: req.delivery === "retiro" ? req.pickupId : null,
      subtotal_clp: subtotal,
      shipping_clp: input.shippingClp,
      total_clp: subtotal + input.shippingClp,
      shipping_service: req.delivery === "retiro" ? "Retiro en tienda" : input.shippingClp === 0 ? "Despacho gratis (cafetería)" : "Despacho Blue Express",
      paid_at: now,
      reserved_until: null,
    })
    .select("id, number")
    .single();
  if (error) throw new Error(`No se pudo crear el pedido: ${error.message}`);

  const { error: itemsError } = await db.from("order_items").insert(items.map((i) => ({ ...i, order_id: order.id })));
  if (itemsError) {
    await db.from("orders").delete().eq("id", order.id);
    throw new Error(itemsError.message);
  }

  await logEvent("pedido_creado", "order", order.id, {
    channel: "online",
    total_clp: subtotal + input.shippingClp,
    delivery: req.delivery,
    fuente: "cafeteria",
    cafeteria: b2bLabel(req.number),
    nota: `Cafetería ${req.business.name} (RUT ${req.business.rut}), solicitud ${b2bLabel(req.number)}`,
    items: items.map((i) => ({ qty: i.quantity, grind: i.grind, product_id: i.product_id })),
    por: input.by,
  });
  await logEvent("pago_confirmado", "order", order.id, { medio: "transferencia", total_clp: subtotal + input.shippingClp, por: input.by });
  await linkB2bOrder(req.id, order.id, order.number, input.by);

  // La cafetería queda aprobada: la primera vez recibe el correo para crear su cuenta
  let access: "enviado" | "ya_aprobada" | "fallo" = "ya_aprobada";
  try {
    const { client, isNew } = await upsertB2bClient(customerId!, req, input.by);
    if (isNew) access = (await sendB2bAccess(client)) ? "enviado" : "fallo";
  } catch (e) {
    console.error("[b2b] cuenta de cafetería:", e);
    access = "fallo";
  }
  return { orderId: order.id as string, number: order.number as number, total: subtotal + input.shippingClp, expected: req.quote.totalClp, access };
}

/**
 * Separa la dirección en calle, número y depto (sugerencia editable en el admin): primero corta lo que viene
 * desde «depto», «local», «oficina»…; luego el número es el que va al final («Av. 11 de Septiembre 2155»,
 * «Pasaje 4 Norte #567»). Si no hay número al final, la calle queda completa para corregirla a mano.
 */
export function splitAddress(line: string): { street: string; number: string; apartment: string } {
  const t = line.trim().replace(/\s+/g, " ");
  const cut = t.search(/[\s,]+(depto|dpto|departamento|of\.?|oficina|local|casa|block|torre|piso)\b/i);
  const main = (cut >= 0 ? t.slice(0, cut) : t).replace(/[\s,]+$/, "");
  const apartment = cut >= 0 ? t.slice(cut).replace(/^[\s,]+/, "") : "";
  const m = main.match(/^(.*?)[\s,]*(?:#|n°|nº|no\.)?\s*(\d+[A-Za-z]?)$/i);
  return m && m[1] ? { street: m[1].replace(/[,#\s]+$/, ""), number: m[2], apartment } : { street: main, number: "", apartment };
}
