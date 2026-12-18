import "server-only";
import { matchComuna } from "@/lib/comunas";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Grind, Product } from "@/lib/catalog-types";
import { logEvent } from "@/lib/events";
import { closeHoldForOrder, handHoldToOrder } from "@/lib/cart-holds";
import { refreshCatalog } from "@/lib/catalog-revalidate";
import { getSettings, shippingQuote } from "@/lib/settings";
import { bxTrackingUrl, parcelItems, parcelSize } from "@/lib/shipping";
import { normalizeSource } from "@/lib/source";
import { isWelcomeSource, welcomeUnitPrice } from "@/lib/welcome";
import { REGIONES } from "@/lib/chile";
import { clp } from "@/lib/catalog-utils";
import { emailLayout, escapeHtml, sendEmail } from "@/lib/email";
import { grindLabel } from "@/lib/grinds";
import { siteUrl } from "@/lib/env";
import { addressKey } from "@/lib/customer-auth";
import { getStaffBuyer, getStaffPrices } from "@/lib/staff-pricing";
import { queueMetaPurchase } from "@/lib/marketing/meta-pixel";

export const RESERVATION_MINUTES = 30;
const GRINDS: Grind[] = ["grano", "fina", "media", "gruesa"];
const MAX_QTY_PER_LINE = 50;

export type LineInput = { productId: string; grind: Grind | null; qty: number };

export type PricedLine = {
  product: Product;
  grind: Grind | null;
  qty: number;
  unitPriceClp: number;
  totalClp: number;
};

/** Datos de un producto para calcular el tamaño del paquete */
type PackProductRow = Pick<Product, "id" | "type" | "weight_g" | "length_cm" | "width_cm" | "height_cm">;

export const orderLabel = (n: number) => `#${String(n).padStart(5, "0")}`;

// Stock -----------------------------------------------------------------------

/** Libera reservas vencidas. Se llama antes de vender y desde el cron. */
/**
 * Vence ya los pedidos sin pagar de un cliente (menos `exceptOrderId`) y devuelve su stock:
 * cuando vuelve a comprar, o cuando cancela el pago en Mercado Pago, el intento anterior no
 * debe dejar productos «agotados» hasta que pasen los 30 minutos de la reserva.
 */
export async function expireCustomerPendingOrders(customerId: string, exceptOrderId?: string) {
  const db = createAdminClient();
  let q = db.from("orders").update({ reserved_until: new Date(Date.now() - 1000).toISOString() }).eq("customer_id", customerId).eq("channel", "online").eq("status", "pendiente_pago");
  if (exceptOrderId) q = q.neq("id", exceptOrderId);
  const { data } = await q.select("id");
  if (data?.length) await expirePendingOrders();
  return data?.length ?? 0;
}

/** Vence ya un pedido sin pagar (el cliente canceló el pago) */
export async function expireOrderNow(orderId: string) {
  const { data } = await createAdminClient()
    .from("orders")
    .update({ reserved_until: new Date(Date.now() - 1000).toISOString() })
    .eq("id", orderId)
    .eq("status", "pendiente_pago")
    .select("id");
  if (data?.length) await expirePendingOrders();
}

export async function expirePendingOrders() {
  const { data, error } = await createAdminClient().rpc("expire_pending_orders");
  if (error) {
    console.error("[orders] expire_pending_orders:", error.message);
    return 0;
  }
  if (data > 0) refreshCatalog();
  return data as number;
}

/**
 * Precios y disponibilidad ACTUALES desde la base de datos (sin caché).
 * Lo que diga el navegador sobre precios se ignora.
 */
export async function priceLines(lines: LineInput[], channel: "online" | "feria") {
  const problems: string[] = [];
  const clean = lines.filter((l) => l && typeof l.productId === "string" && l.qty > 0);
  if (!clean.length) return { lines: [] as PricedLine[], subtotal: 0, problems: ["El carrito está vacío."] };

  const db = createAdminClient();
  const ids = [...new Set(clean.map((l) => l.productId))];
  const { data: products, error } = await db
    .from("products")
    .select(
      "id, name, slug, type, category_id, description, origin, process, variety, tasting_notes, price_clp, track_stock, stock, low_stock_threshold, image_urls, active, visible_online, weight_g, length_cm, width_cm, height_cm",
    )
    .in("id", ids);
  if (error) throw new Error(error.message);

  const { data: bundleItems } = await db
    .from("bundle_items")
    .select("bundle_id, product_id, quantity, products:product_id (name, stock, track_stock, type, weight_g, length_cm, width_cm, height_cm)")
    .in("bundle_id", ids);

  const priced: PricedLine[] = [];
  const needs = new Map<string, { qty: number; stock: number; name: string }>();
  const need = (id: string, name: string, stock: number, qty: number) => {
    const cur = needs.get(id) ?? { qty: 0, stock, name };
    cur.qty += qty;
    needs.set(id, cur);
  };

  for (const l of clean) {
    const p = products?.find((x) => x.id === l.productId);
    const sellable =
      p && p.active && (channel === "feria" ? true : p.visible_online && p.type !== "preparado");
    if (!p || !sellable) {
      problems.push("Uno de los productos ya no está disponible.");
      continue;
    }
    const qty = Math.min(Math.floor(l.qty), MAX_QTY_PER_LINE);
    let grind: Grind | null = null;
    if (p.type === "cafe") {
      if (!l.grind || !GRINDS.includes(l.grind)) {
        problems.push(`Elige la molienda de ${p.name}.`);
        continue;
      }
      grind = l.grind;
    } else if (p.type === "promocion") {
      // Promoción con café: la molienda se elige para el pack (en la feria es opcional)
      const hasCoffee = bundleItems?.some((b) => b.bundle_id === p.id && (b.products as unknown as { type: string } | null)?.type === "cafe");
      if (hasCoffee) {
        if (l.grind && GRINDS.includes(l.grind)) grind = l.grind;
        else if (channel !== "feria") {
          problems.push(`Elige la molienda de ${p.name}.`);
          continue;
        }
      }
    }
    priced.push({
      product: p as Product,
      grind,
      qty,
      unitPriceClp: p.price_clp,
      totalClp: p.price_clp * qty,
    });

    if (p.type === "promocion") {
      for (const b of bundleItems?.filter((x) => x.bundle_id === p.id) ?? []) {
        const comp = b.products as unknown as { name: string; stock: number; track_stock: boolean };
        if (comp?.track_stock) need(b.product_id, comp.name, comp.stock, b.quantity * qty);
      }
    } else if (p.track_stock) {
      need(p.id, p.name, p.stock, qty);
    }
  }

  for (const n of needs.values()) {
    if (n.qty > n.stock) {
      problems.push(
        n.stock === 0
          ? `${n.name} se agotó.`
          : `Solo quedan ${n.stock} de ${n.name} (pediste ${n.qty}).`,
      );
    }
  }

  const subtotal = priced.reduce((s, l) => s + l.totalClp, 0);
  return { lines: priced, subtotal, problems, bundleItems: bundleItems ?? [] };
}

/** Reserva el stock de un pedido; si falta, borra el pedido y explica qué faltó */
export async function reserveOrDelete(orderId: string) {
  const db = createAdminClient();
  let { error } = await db.rpc("reserve_order_stock", { p_order_id: orderId });
  // Si falta stock, puede estar retenido por reservas vencidas: se liberan y se reintenta
  if (error && /SIN_STOCK/.test(error.message) && (await expirePendingOrders()) > 0) {
    ({ error } = await db.rpc("reserve_order_stock", { p_order_id: orderId }));
  }
  if (!error) return null;

  await db.from("orders").delete().eq("id", orderId);
  const missing = /SIN_STOCK:([0-9a-f-]{36})/.exec(error.message)?.[1];
  if (missing) {
    const { data } = await db.from("products").select("name").eq("id", missing).maybeSingle();
    return `${data?.name ?? "Un producto"} se agotó mientras comprabas.`;
  }
  console.error("[orders] reserve_order_stock:", error.message);
  return "No pudimos reservar el stock. Intenta de nuevo.";
}

// Pedido online -----------------------------------------------------------------

export type CheckoutInput = {
  email: string;
  name: string;
  phone: string;
  marketing: boolean;
  /** Canal de llegada del visitante (ver src/lib/source.ts) */
  source?: string | null;
  /** El checkout mostró el descuento de bienvenida del QR de feria */
  welcome?: boolean;
  delivery: "retiro" | "despacho";
  pickupLocationId?: string;
  address?: {
    street: string;
    number: string;
    apartment?: string;
    commune: string;
    region: string;
    notes?: string;
  };
  lines: LineInput[];
  /**
   * Es para regalo: dedicatoria y nombre de quien recibe (se guarda como evento «regalo» del pedido).
   * Con despacho, `shipTo` dice quién recibe el paquete: si es «destinatario», la dirección es la suya
   * y su nombre y teléfono van con la dirección del pedido (para la etiqueta de Blue Express).
   */
  gift?: { message?: string; recipient?: string; recipientPhone?: string; shipTo?: "destinatario" | "comprador" };
};

export type CheckoutResult =
  | { ok: true; orderId: string; orderNumber: number; totalClp: number }
  | { ok: false; errors: string[]; code?: "bienvenida_usada" };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateCheckout(input: CheckoutInput): string[] {
  const e: string[] = [];
  if (!EMAIL_RE.test(input.email?.trim() ?? "")) e.push("Ingresa un correo válido.");
  if ((input.name?.trim().length ?? 0) < 2) e.push("Ingresa tu nombre.");
  if ((input.phone?.replace(/\D/g, "").length ?? 0) < 8) e.push("Ingresa un teléfono válido.");
  if (input.delivery === "retiro" && !input.pickupLocationId) e.push("Elige dónde retirar.");
  if (input.delivery === "despacho") {
    const a = input.address;
    if (!a?.street?.trim()) e.push("Ingresa la calle.");
    if (!a?.number?.trim()) e.push("Ingresa el número de la dirección.");
    if (!a?.commune?.trim()) e.push("Elige la comuna.");
    else if (a.region && !matchComuna(a.region, a.commune)) e.push("Elige la comuna de la lista.");
    if (!a?.region || !(REGIONES as readonly string[]).includes(a.region)) e.push("Elige la región.");
    // Regalo con despacho: quién lo recibe; si es la otra persona, su nombre y teléfono para Blue Express
    if (input.gift) {
      if (input.gift.shipTo !== "destinatario" && input.gift.shipTo !== "comprador") e.push("Indica quién recibe el pedido de regalo.");
      if (input.gift.shipTo === "destinatario") {
        if ((input.gift.recipient?.trim().length ?? 0) < 2) e.push("Ingresa el nombre de quien recibe el regalo.");
        if ((input.gift.recipientPhone?.replace(/\D/g, "").length ?? 0) < 8) e.push("Ingresa el teléfono de quien recibe el regalo.");
      }
    }
  }
  if (input.delivery !== "retiro" && input.delivery !== "despacho") e.push("Elige cómo recibir tu pedido.");
  return e;
}

export async function createOnlineOrder(input: CheckoutInput): Promise<CheckoutResult> {
  const errors = validateCheckout(input);
  if (errors.length) return { ok: false, errors };

  let priced = await priceLines(input.lines, "online");
  if (priced.problems.length && (await expirePendingOrders()) > 0) {
    priced = await priceLines(input.lines, "online");
  }
  if (priced.problems.length) return { ok: false, errors: priced.problems };

  const db = createAdminClient();
  const email = input.email.trim().toLowerCase();

  // Precio equipo (src/lib/staff-pricing.ts): administrador con sesión iniciada que paga con su propio correo
  const staffBuyer = await getStaffBuyer();
  const isStaff = staffBuyer?.email === email;
  let staffDiscountClp = 0;
  if (isStaff) {
    const prices = await getStaffPrices();
    const lines = priced.lines.map((l) => {
      const unitPriceClp = prices[l.product.id] ?? l.unitPriceClp;
      return { ...l, unitPriceClp, totalClp: unitPriceClp * l.qty };
    });
    const subtotal = lines.reduce((s, l) => s + l.totalClp, 0);
    staffDiscountClp = priced.subtotal - subtotal;
    priced = { ...priced, lines, subtotal };
  }

  // Descuento de bienvenida (QR de feria o anuncio de Meta): solo en la primera compra online del correo
  let welcomeDiscountClp = 0;
  if (input.welcome && !isStaff) {
    const pct = (await getSettings()).welcomePct;
    if (pct > 0 && isWelcomeSource(normalizeSource(input.source))) {
      const { data: prev } = await db.from("customers").select("id").eq("email", email).maybeSingle();
      const { count } = prev
        ? await db
            .from("orders")
            .select("id", { count: "exact", head: true })
            .eq("customer_id", prev.id)
            .eq("channel", "online")
            .in("status", ["pagado", "en_preparacion", "despachado", "listo_retiro", "entregado"])
        : { count: 0 };
      if ((count ?? 0) > 0) {
        return {
          ok: false,
          code: "bienvenida_usada",
          errors: ["El descuento de bienvenida es para la primera compra online y este correo ya compró antes. Revisa el total y vuelve a pagar."],
        };
      }
      const lines = priced.lines.map((l) => {
        const unitPriceClp = welcomeUnitPrice(l.unitPriceClp, pct);
        return { ...l, unitPriceClp, totalClp: unitPriceClp * l.qty };
      });
      const subtotal = lines.reduce((s, l) => s + l.totalClp, 0);
      welcomeDiscountClp = priced.subtotal - subtotal;
      priced = { ...priced, lines, subtotal };
    }
  }

  // Entrega
  let shippingClp = 0;
  let shippingService: string | null = null;
  let pickupLocationId: string | null = null;
  if (input.delivery === "despacho") {
    // Talla de la caja en que caben los productos (las promociones se abren en sus productos)
    const settings = await getSettings();
    const comps = (priced.bundleItems ?? []).map((b) => ({ id: b.product_id, ...(b.products as unknown as Omit<PackProductRow, "id">) }));
    const size = parcelSize(
      parcelItems(
        priced.lines.map((l) => ({ productId: l.product.id, qty: l.qty })),
        [...priced.lines.map((l) => l.product as PackProductRow), ...comps],
        (priced.bundleItems ?? []).map((b) => ({ bundle_id: b.bundle_id, product_id: b.product_id, quantity: b.quantity })),
      ),
      settings.boxes,
    );
    // El precio equipo no tiene despacho gratis
    const quote = shippingQuote(isStaff ? { ...settings, freeShippingFromClp: null } : settings, input.address!.region, input.address!.commune, priced.subtotal, size);
    if (!quote) return { ok: false, errors: ["Por ahora no despachamos a esa región. Puedes elegir retiro."] };
    shippingClp = quote.priceClp;
    shippingService = quote.service;
  } else {
    const { data: loc } = await db
      .from("pickup_locations")
      .select("id")
      .eq("id", input.pickupLocationId!)
      .eq("active", true)
      .maybeSingle();
    if (!loc) return { ok: false, errors: ["El lugar de retiro ya no está disponible."] };
    pickupLocationId = loc.id;
  }

  // Cliente (sin cuenta: se identifica por correo)
  const { data: existing } = await db.from("customers").select("id, marketing_consent").eq("email", email).maybeSingle();
  let customerId = existing?.id as string | undefined;
  const consent =
    input.marketing && !existing?.marketing_consent
      ? { marketing_consent: true, marketing_consent_at: new Date().toISOString() }
      : {};
  if (customerId) {
    await db.from("customers").update({ name: input.name.trim(), phone: input.phone.trim(), ...consent }).eq("id", customerId);
  } else {
    const { data: created, error } = await db
      .from("customers")
      .insert({ email, name: input.name.trim(), phone: input.phone.trim(), ...consent })
      .select("id")
      .single();
    if (error) throw new Error(`No se pudo registrar el cliente: ${error.message}`);
    customerId = created.id;
  }

  const address =
    input.delivery === "despacho"
      ? {
          street: input.address!.street.trim(),
          number: input.address!.number.trim(),
          apartment: input.address!.apartment?.trim() || null,
          // Nombre de la lista de comunas (nunca «PROVIDENCIA» o «Probidencia»)
          commune: matchComuna(input.address!.region, input.address!.commune) ?? input.address!.commune.trim(),
          region: input.address!.region,
          notes: input.address!.notes?.trim() || null,
        }
      : null;
  const giftDirect = !!address && input.gift?.shipTo === "destinatario";
  const shippingAddress =
    address && giftDirect
      ? { ...address, recipient_name: input.gift!.recipient!.trim().slice(0, 80), recipient_phone: input.gift!.recipientPhone!.trim().slice(0, 30) }
      : address;
  // La dirección de quien recibe un regalo no se guarda en las direcciones de quien compra
  if (address && !giftDirect) {
    // Solo se guarda si es nueva para este cliente (así no se acumulan direcciones repetidas)
    const { data: saved } = await db
      .from("addresses")
      .select("street, number, apartment, commune, region")
      .eq("customer_id", customerId);
    if (!saved?.some((a) => addressKey(a) === addressKey(address))) {
      await db.from("addresses").insert({ customer_id: customerId, ...address });
    }
  }

  const reservedUntil = new Date(Date.now() + RESERVATION_MINUTES * 60_000);
  const { data: order, error: orderError } = await db
    .from("orders")
    .insert({
      channel: "online",
      status: "pendiente_pago",
      customer_id: customerId,
      delivery: input.delivery,
      shipping_address: shippingAddress,
      pickup_location_id: pickupLocationId,
      subtotal_clp: priced.subtotal,
      shipping_clp: shippingClp,
      total_clp: priced.subtotal + shippingClp,
      shipping_service: shippingService,
      reserved_until: reservedUntil.toISOString(),
    })
    .select("id, number, total_clp")
    .single();
  if (orderError) throw new Error(`No se pudo crear el pedido: ${orderError.message}`);

  if (input.gift) {
    await logEvent("regalo", "order", order.id, {
      mensaje: input.gift.message?.trim().slice(0, 300) || null,
      recibe: input.gift.recipient?.trim().slice(0, 80) || null,
      ...(address ? { directo: giftDirect } : {}),
    }).catch((e) => console.error("[orders] regalo:", e));
  }

  const { error: itemsError } = await db.from("order_items").insert(
    priced.lines.map((l) => ({
      order_id: order.id,
      product_id: l.product.id,
      product_name: l.product.name,
      unit_price_clp: l.unitPriceClp,
      quantity: l.qty,
      grind: l.grind,
    })),
  );
  if (itemsError) {
    await db.from("orders").delete().eq("id", order.id);
    throw new Error(`No se pudo guardar el detalle del pedido: ${itemsError.message}`);
  }

  // Un intento anterior del mismo cliente que quedó sin pagar ya no retiene stock: vuelve a comprar ahora
  await expireCustomerPendingOrders(customerId!, order.id);
  // Carrito armado desde el admin: el pedido toma el stock que estaba reservado para el cliente
  await handHoldToOrder(customerId!, order.id).catch((e) => console.error("[orders] reserva del carrito:", e));
  const stockError = await reserveOrDelete(order.id);
  if (stockError) return { ok: false, errors: [stockError] };

  refreshCatalog();
  await logEvent("pedido_creado", "order", order.id, {
    channel: "online",
    total_clp: order.total_clp,
    delivery: input.delivery,
    fuente: normalizeSource(input.source) ?? "directo",
    ...(welcomeDiscountClp ? { descuento_bienvenida: welcomeDiscountClp } : {}),
    ...(isStaff ? { precio_equipo: true, descuento_equipo: staffDiscountClp } : {}),
    items: priced.lines.map((l) => ({ product_id: l.product.id, qty: l.qty, grind: l.grind })),
  });

  return { ok: true, orderId: order.id, orderNumber: order.number, totalClp: order.total_clp };
}

// Lectura -----------------------------------------------------------------------

export async function getOrder(orderId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) return null;
  const { data } = await createAdminClient()
    .from("orders")
    .select(
      "*, customers (email, name, phone, auth_user_id), order_items (id, product_id, product_name, unit_price_clp, quantity, grind), pickup_locations (name, address, hours)",
    )
    .eq("id", orderId)
    .maybeSingle();
  return data;
}

export type OrderWithDetails = NonNullable<Awaited<ReturnType<typeof getOrder>>>;

// Confirmación de pago ------------------------------------------------------------

/**
 * Marca un pedido como pagado. Es idempotente: si Mercado Pago avisa dos veces
 * o el cliente recarga la página de retorno, no pasa nada más.
 */
export async function confirmOrderPaid(orderId: string, paymentId: string, amountClp: number) {
  const db = createAdminClient();
  const order = await getOrder(orderId);
  if (!order) {
    console.error(`[orders] Pago ${paymentId} para pedido inexistente ${orderId}`);
    return;
  }
  if (order.mp_payment_id === paymentId && order.status !== "pendiente_pago") return;

  if (Math.round(amountClp) !== order.total_clp) {
    await logEvent("pago_monto_distinto", "order", orderId, {
      payment_id: paymentId,
      pagado: amountClp,
      esperado: order.total_clp,
    });
  }

  if (order.status === "pendiente_pago") {
    const { data: updated, error } = await db
      .from("orders")
      .update({ status: "pagado", paid_at: new Date().toISOString(), mp_payment_id: paymentId, reserved_until: null, updated_at: new Date().toISOString() })
      .eq("id", orderId)
      .eq("status", "pendiente_pago")
      .select("id");
    if (error?.code === "23505") {
      await logEvent("pago_duplicado", "order", orderId, { payment_id: paymentId });
      return;
    }
    if (error) throw new Error(error.message);
    if (updated?.length) {
      await logEvent("pago_confirmado", "order", orderId, { payment_id: paymentId, total_clp: order.total_clp });
      await sendOrderConfirmation(order);
      await sendStoreOrderAlert(order).catch((e) => console.error("[orders] aviso a la tienda:", e));
      await closeHoldForOrder(orderId).catch((e) => console.error("[orders] reserva del carrito:", e));
      queueMetaPurchase({ ...order, status: "pagado", paid_at: new Date().toISOString() });
    }
    return;
  }

  if (order.status === "pagado" || order.mp_payment_id) {
    // Ya estaba pagado con otro pago: posible cobro doble
    if (order.mp_payment_id !== paymentId) {
      await logEvent("pago_duplicado", "order", orderId, { payment_id: paymentId, anterior: order.mp_payment_id });
    }
    return;
  }

  // Pago aprobado después de que venció la reserva: el stock ya se liberó
  const { error } = await db
    .from("orders")
    .update({ status: "pagado", paid_at: new Date().toISOString(), mp_payment_id: paymentId, updated_at: new Date().toISOString() })
    .eq("id", orderId);
  if (error) throw new Error(error.message);
  await logEvent("pago_tardio", "order", orderId, {
    payment_id: paymentId,
    estado_anterior: order.status,
    nota: "El pago llegó después de liberar el stock. Revisa si hay unidades o coordina con el cliente.",
  });
  await sendOrderConfirmation(order);
  await sendStoreOrderAlert(order, true).catch((e) => console.error("[orders] aviso a la tienda:", e));
  await closeHoldForOrder(orderId).catch((e) => console.error("[orders] reserva del carrito:", e));
  queueMetaPurchase({ ...order, status: "pagado", paid_at: new Date().toISOString() });
}

async function sendOrderConfirmation(order: OrderWithDetails) {
  const customer = order.customers as { email: string; name: string } | null;
  if (!customer?.email) return;
  const items = (order.order_items as { product_name: string; quantity: number; unit_price_clp: number; grind: Grind | null }[])
    .map(
      (i) =>
        `<tr><td style="padding:6px 0">${i.quantity} × ${escapeHtml(i.product_name)}${
          i.grind ? ` <span style="color:#8b7c70">(molienda ${grindLabel(i.grind)?.toLowerCase()})</span>` : ""
        }</td><td align="right">${clp(i.unit_price_clp * i.quantity)}</td></tr>`,
    )
    .join("");
  const pickup = order.pickup_locations as { name: string; address: string; hours: string } | null;
  const delivery =
    order.delivery === "retiro" && pickup
      ? `<p><b>Retiro:</b> ${escapeHtml(pickup.name)}, ${escapeHtml(pickup.address)} · ${escapeHtml(pickup.hours)}. Te avisaremos cuando esté listo.</p>`
      : `<p><b>Despacho:</b> te enviaremos el número de seguimiento cuando salga tu pedido.</p>`;

  await sendEmail({
    to: customer.email,
    subject: `Recibimos tu pedido ${orderLabel(order.number)}`,
    html: emailLayout(
      `¡Gracias, ${customer.name?.split(" ")[0] ?? ""}!`,
      `<p>Tu pago fue aprobado y ya estamos preparando tu pedido <b>${orderLabel(order.number)}</b>.</p>
<table width="100%" style="border-top:1px solid #eee;border-bottom:1px solid #eee;margin:16px 0">${items}
<tr><td style="padding:6px 0;color:#8b7c70">Envío</td><td align="right">${clp(order.shipping_clp)}</td></tr>
<tr><td style="padding:6px 0"><b>Total</b></td><td align="right"><b>${clp(order.total_clp)}</b></td></tr></table>
${delivery}
<p><a href="${siteUrl()}/pedido/${order.id}" style="color:#387b4d">Ver el estado de tu pedido</a></p>
<p style="color:#8b7c70;font-size:13px">La boleta te llega directamente desde Mercado Pago.</p>`,
    ),
  });
}

/** Datos de regalo del pedido (dedicatoria y quien recibe), si el cliente lo marcó */
export async function getGift(orderId: string): Promise<{ mensaje: string | null; recibe: string | null } | null> {
  const { data } = await createAdminClient().from("events").select("data").eq("type", "regalo").eq("entity_id", orderId).limit(1).maybeSingle();
  return (data?.data as { mensaje: string | null; recibe: string | null } | undefined) ?? null;
}

/**
 * Aviso a la tienda (backoffice) de un pedido online pagado, para empezar a prepararlo.
 * Llega al correo de contacto de Configuración (contacto@ → Gmail de la tienda).
 */
async function sendStoreOrderAlert(order: OrderWithDetails, late = false) {
  const { contactEmail } = await getSettings();
  if (!contactEmail || order.channel !== "online") return;
  const customer = order.customers as { email: string; name: string | null; phone: string | null } | null;
  const items = (order.order_items as { product_name: string; quantity: number; unit_price_clp: number; grind: Grind | null }[])
    .map(
      (i) =>
        `<tr><td style="padding:6px 0"><b>${i.quantity} ×</b> ${escapeHtml(i.product_name)}${
          i.grind ? ` <span style="color:#8b7c70">(molienda ${grindLabel(i.grind)?.toLowerCase()})</span>` : ""
        }</td><td align="right">${clp(i.unit_price_clp * i.quantity)}</td></tr>`,
    )
    .join("");
  const pickup = order.pickup_locations as { name: string; address: string } | null;
  const a = order.shipping_address as Record<string, string | null> | null;
  const delivery =
    order.delivery === "retiro"
      ? `<b>Retiro</b> en ${escapeHtml(pickup?.name ?? "lugar de retiro")}`
      : `<b>Despacho</b> a ${escapeHtml([a?.street, a?.number, a?.apartment].filter(Boolean).join(" "))}, ${escapeHtml([a?.commune, a?.region].filter(Boolean).join(", "))}${
          a?.notes ? `<br><span style="color:#8b7c70">Nota: ${escapeHtml(a.notes)}</span>` : ""
        }${a?.recipient_name ? `<br>🎁 <b>Recibe:</b> ${escapeHtml(a.recipient_name)}${a.recipient_phone ? ` · ${escapeHtml(a.recipient_phone)}` : ""}` : ""}`;
  const adminUrl = `${siteUrl()}/admin/pedidos/${order.id}`;
  const gift = await getGift(order.id);
  const giftHtml = gift
    ? `<p style="background:#eef5f0;padding:10px 12px;border-radius:10px">🎁 <b>Es para regalo:</b> envuélvelo, escribe la dedicatoria en una tarjeta y no incluyas precios ni boleta en el paquete.${
        gift.recibe ? `<br>Va a nombre de: <b>${escapeHtml(gift.recibe)}</b>` : ""
      }${gift.mensaje ? `<br>Dedicatoria: «${escapeHtml(gift.mensaje)}»` : ""}</p>`
    : "";

  const sent = await sendEmail({
    to: contactEmail,
    // En Preview (master) las compras son de prueba: que no se confundan con pedidos reales
    subject: `${process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production" ? "[PRUEBA] " : ""}${late ? "⚠️ Pago tardío" : "Nuevo pedido"} ${orderLabel(order.number)} · ${clp(order.total_clp)} · ${order.delivery === "retiro" ? "Retiro" : a?.commune ?? "Despacho"}`,
    html: emailLayout(
      `Nuevo pedido ${orderLabel(order.number)}`,
      `${late ? `<p style="background:#fbeee6;padding:10px 12px;border-radius:10px"><b>El pago llegó después de que venció la reserva:</b> el stock ya se había liberado. Revisa que haya unidades antes de prepararlo.</p>` : ""}
<p><b>${escapeHtml(customer?.name ?? "Cliente")}</b><br>${escapeHtml(customer?.email ?? "")}${customer?.phone ? ` · ${escapeHtml(customer.phone)}` : ""}</p>
<p>${delivery}</p>
${giftHtml}
<table width="100%" style="border-top:1px solid #eee;border-bottom:1px solid #eee;margin:16px 0">${items}
<tr><td style="padding:6px 0;color:#8b7c70">Envío</td><td align="right">${clp(order.shipping_clp)}</td></tr>
<tr><td style="padding:6px 0"><b>Total pagado</b></td><td align="right"><b>${clp(order.total_clp)}</b></td></tr></table>
<p style="margin:24px 0"><a href="${adminUrl}" style="background:#387b4d;color:#fff;padding:12px 22px;border-radius:999px;text-decoration:none">Gestionar el pedido</a></p>`,
    ),
  });
  await logEvent(sent ? "aviso_tienda" : "aviso_tienda_fallido", "order", order.id, { a: contactEmail.replace(/^[^@]*/, "…") });
}

/** Avisos al cliente cuando cambia el estado del pedido */
export async function notifyStatusChange(order: OrderWithDetails, status: string) {
  const customer = order.customers as { email: string; name: string } | null;
  if (!customer?.email || order.channel !== "online") return;
  const pickup = order.pickup_locations as { name: string; address: string; hours: string } | null;
  const isPickup = order.delivery === "retiro";
  const messages: Record<string, [string, string] | undefined> = {
    en_preparacion: [
      `Estamos preparando tu pedido ${orderLabel(order.number)}`,
      isPickup
        ? "<p>Ya estamos preparando tu pedido. Te escribiremos apenas esté listo para retirar.</p>"
        : "<p>Ya estamos preparando tu pedido. Te escribiremos cuando salga con Blue Express, con su número de seguimiento.</p>",
    ],
    despachado: [
      `Tu pedido ${orderLabel(order.number)} va en camino`,
      `<p>Tu pedido salió hacia ${escapeHtml((order.shipping_address as { commune?: string } | null)?.commune ?? "tu dirección")}.</p>${
        order.tracking_number
          ? `<p>Número de seguimiento Blue Express: <b>${escapeHtml(order.tracking_number)}</b></p><p><a href="${escapeHtml(bxTrackingUrl(order.tracking_number))}">Ver dónde va tu pedido</a></p>`
          : ""
      }`,
    ],
    listo_retiro: [
      `Tu pedido ${orderLabel(order.number)} está listo para retiro`,
      pickup
        ? `<p>Puedes retirarlo en <b>${escapeHtml(pickup.name)}</b>, ${escapeHtml(pickup.address)}.</p><p>Horario: ${escapeHtml(pickup.hours)}</p>`
        : "<p>Ya puedes retirarlo.</p>",
    ],
    entregado: isPickup
      ? [
          `Retiraste tu pedido ${orderLabel(order.number)}`,
          "<p>¡Gracias por pasar a buscarlo! Esperamos que disfrutes tu café.</p><p>Si algo no está bien, responde este correo y lo vemos.</p>",
        ]
      : [
          `Tu pedido ${orderLabel(order.number)} fue entregado`,
          "<p>Blue Express nos informó que tu pedido fue entregado. ¡Esperamos que disfrutes tu café!</p><p>Si algo no está bien, responde este correo y lo vemos.</p>",
        ],
  };
  const m = messages[status];
  if (!m) return;
  await sendEmail({
    to: customer.email,
    subject: m[0],
    html: emailLayout(m[0], `${m[1]}<p><a href="${siteUrl()}/pedido/${order.id}" style="color:#387b4d">Ver el estado de tu pedido</a></p>`),
  });
}

export function preferenceItems(order: OrderWithDetails) {
  const items = (order.order_items as { product_id: string; product_name: string; quantity: number; unit_price_clp: number; grind: Grind | null }[]).map((i) => ({
    id: i.product_id,
    title: i.grind ? `${i.product_name} (molienda ${grindLabel(i.grind)?.toLowerCase()})` : i.product_name,
    quantity: i.quantity,
    unitPriceClp: i.unit_price_clp,
  }));
  if (order.shipping_clp > 0) {
    items.push({ id: "despacho", title: "Despacho a domicilio", quantity: 1, unitPriceClp: order.shipping_clp });
  }
  return items;
}
