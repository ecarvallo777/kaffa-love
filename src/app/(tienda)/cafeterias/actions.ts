"use server";

import { addB2bRequest, b2bLabel, getB2bConfig, recentRequestsFrom, type B2bRequest } from "@/lib/b2b";
import { b2bQuote, normalizeRut, type B2bLine } from "@/lib/b2b-quote";
import { getCatalog } from "@/lib/catalog";
import { displayName, clp } from "@/lib/catalog-utils";
import { REGIONES } from "@/lib/chile";
import { matchComuna } from "@/lib/comunas";
import { emailLayout, escapeHtml, sendEmail } from "@/lib/email";
import { logEvent } from "@/lib/events";
import { grindLabel } from "@/lib/grinds";
import { getPickupLocations } from "@/lib/pickup";
import { getSettings } from "@/lib/settings";
import { getCustomer } from "@/lib/customer-auth";
import { getB2bClient, refreshB2bClient } from "@/lib/b2b-clients";
import { rateFor, ratePrice } from "@/lib/shipping";
import type { Grind } from "@/lib/catalog-types";

export type B2bOrderInput = {
  name: string;
  rut: string;
  giro: string;
  address: string;
  commune: string;
  region: string;
  contactName: string;
  email: string;
  phone: string;
  deliveryAddress: string;
  notes: string;
  delivery: "despacho" | "retiro";
  pickupId: string | null;
  lines: B2bLine[];
  /** Campo trampa: las personas lo dejan vacío */
  website: string;
};

export type B2bOrderResult = { ok: true; number: string } | { ok: false; error: string };

const GRIND_VALUES: Grind[] = ["grano", "fina", "media", "gruesa"];
const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

export async function submitB2bOrder(input: B2bOrderInput): Promise<B2bOrderResult> {
  try {
    // Un robot que llena el campo oculto recibe un "ok" falso y no se guarda nada
    if (text(input.website, 200)) return { ok: true, number: "" };

    const [config, catalog, settings, pickups] = await Promise.all([getB2bConfig(), getCatalog(), getSettings(), getPickupLocations()]);
    if (!config.active) return { ok: false, error: "Por ahora no estamos tomando pedidos para cafeterías. Escríbenos por WhatsApp." };

    const business = {
      name: text(input.name, 120),
      rut: normalizeRut(text(input.rut, 20)),
      giro: text(input.giro, 120),
      address: text(input.address, 160),
      commune: text(input.commune, 60),
      region: text(input.region, 60),
    };
    const contact = { name: text(input.contactName, 80), email: text(input.email, 120).toLowerCase(), phone: text(input.phone, 20) };
    if (!business.name || !business.giro || !business.address || !business.commune || !contact.name || !contact.phone)
      return { ok: false, error: "Completa todos los datos de facturación y contacto." };
    if (!business.rut) return { ok: false, error: "El RUT no es válido. Revisa el dígito verificador." };
    if (!(REGIONES as readonly string[]).includes(business.region)) return { ok: false, error: "Elige la región." };
    // La comuna se guarda como en la lista (nunca «PROVIDENCIA» o «Probidencia»)
    const commune = matchComuna(business.region, business.commune);
    if (!commune) return { ok: false, error: "Elige la comuna de la lista." };
    business.commune = commune;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email)) return { ok: false, error: "El correo no es válido." };
    if (contact.phone.replace(/\D/g, "").length < 8) return { ok: false, error: "El WhatsApp no es válido." };

    const delivery = input.delivery === "retiro" ? "retiro" : "despacho";
    const pickup = delivery === "retiro" ? (pickups.find((p) => p.id === input.pickupId) ?? pickups[0]) : null;
    if (delivery === "retiro" && !pickup) return { ok: false, error: "Por ahora no hay lugar de retiro. Elige despacho." };

    const lines: B2bLine[] = (Array.isArray(input.lines) ? input.lines : []).slice(0, 20).map((l) => ({
      productId: String(l.productId),
      kg: Math.floor(Number(l.kg)),
      grind: GRIND_VALUES.includes(l.grind) ? l.grind : "grano",
    }));
    if (lines.some((l) => !Number.isFinite(l.kg) || l.kg < 0 || l.kg > 100)) return { ok: false, error: "Revisa los kilos de cada café (de 0 a 100)." };

    const prices = config.prices.filter((p) => p.netKg > 0 && catalog.products.some((x) => x.id === p.productId));
    const terms = { volumeKg: config.volumeKg, freeShippingKg: config.freeShippingKg, ivaPct: settings.ivaPct, prices };
    const regionRate = settings.shippingRates.find((r) => r.region === business.region && r.enabled);
    const quote = b2bQuote(terms, lines, delivery, business.region, (size) => (regionRate ? ratePrice(rateFor(regionRate, business.commune, settings.communeRates), size) : null));
    if (!quote.kg) return { ok: false, error: "Elige al menos 1 kg de café." };

    if ((await recentRequestsFrom(contact.email)) >= 3)
      return { ok: false, error: "Ya recibimos varios pedidos de este correo hoy. Te contactaremos pronto; si es urgente, escríbenos por WhatsApp." };

    const nameOf = (id: string) => {
      const p = catalog.products.find((x) => x.id === id);
      return p ? displayName(p).title : "Café";
    };
    // Cafetería aprobada con su sesión: el pedido queda asociado a ella
    const customer = await getCustomer();
    const client = customer ? await getB2bClient(customer.id) : null;

    const req = await addB2bRequest({
      ...(client && { customerId: client.customerId }),
      business: { ...business, rut: business.rut },
      contact,
      delivery,
      deliveryAddress: delivery === "despacho" ? text(input.deliveryAddress, 160) : "",
      pickupId: pickup?.id ?? null,
      lines: quote.lines.map((l) => ({ ...l, name: nameOf(l.productId) })),
      quote: { kg: quote.kg, volume: quote.volume, productsNetClp: quote.productsNetClp, shippingClp: quote.shippingClp, freeShipping: quote.freeShipping, ivaClp: quote.ivaClp, totalClp: quote.totalClp },
      notes: text(input.notes, 1000),
    });
    if (client) await refreshB2bClient(client.customerId, req);
    const label = b2bLabel(req.number);
    await logEvent("pedido_b2b", "b2b", req.id, { numero: label, kg: quote.kg, neto: quote.productsNetClp, total: quote.totalClp });

    await Promise.all([notifyStore(req, settings.contactEmail, pickup?.address ?? null), notifyCustomer(req, pickup ? `${pickup.address} (${pickup.hours})` : null)]);
    return { ok: true, number: label };
  } catch (e) {
    console.error("[b2b] No se pudo guardar el pedido:", e);
    return { ok: false, error: "No pudimos recibir el pedido. Inténtalo de nuevo o escríbenos por WhatsApp." };
  }
}

function summaryTable(r: B2bRequest) {
  const row = (k: string, v: string) => `<tr><td style="padding:6px 0;color:#8b7c70">${k}</td><td align="right"><b>${v}</b></td></tr>`;
  const q = r.quote;
  return `<table width="100%" style="border-top:1px solid #eee;border-bottom:1px solid #eee;margin:16px 0">
${r.lines.map((l) => row(`${escapeHtml(l.name)} · ${l.kg} kg · ${escapeHtml(grindLabel(l.grind) ?? "")}`, `${clp(l.netClp)} <span style="font-weight:normal;color:#8b7c70">(${clp(l.netKg)}/kg)</span>`)).join("\n")}
${row("Neto", clp(q.productsNetClp))}
${row("IVA", clp(q.ivaClp))}
${row(r.delivery === "retiro" ? "Retiro" : "Despacho", r.delivery === "retiro" || q.freeShipping ? "Gratis" : q.shippingClp === null ? "Por confirmar" : clp(q.shippingClp))}
${row("Total con IVA", clp(q.totalClp))}
</table>`;
}

async function notifyStore(r: B2bRequest, to: string, pickup: string | null) {
  if (!to) return;
  const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "").replace(/\/$/, "");
  const b = r.business;
  await sendEmail({
    to,
    subject: `Pedido de cafetería ${b2bLabel(r.number)} · ${r.business.name} · ${r.quote.kg} kg`,
    html: emailLayout(
      `Nuevo pedido de cafetería ${b2bLabel(r.number)}`,
      `${r.customerId ? `<p style="color:#387b4d"><b>Cafetería con cuenta</b> (ya te compró antes).</p>` : ""}<p><b>${escapeHtml(b.name)}</b> · RUT ${escapeHtml(b.rut)} · ${escapeHtml(b.giro)}<br>${escapeHtml(b.address)}, ${escapeHtml(b.commune)}, ${escapeHtml(b.region)}</p>
<p>Contacto: ${escapeHtml(r.contact.name)} · ${escapeHtml(r.contact.email)} · ${escapeHtml(r.contact.phone)}</p>
<p>Entrega: ${r.delivery === "retiro" ? `retiro en ${escapeHtml(pickup ?? "la tienda")}` : `despacho${r.deliveryAddress ? ` a ${escapeHtml(r.deliveryAddress)}` : " a la dirección de facturación"}`}</p>
${summaryTable(r)}
${r.notes ? `<p>Comentarios: ${escapeHtml(r.notes)}</p>` : ""}
<p>Confírmale disponibilidad, fecha y los datos de transferencia, y emite la factura cuando pague.</p>
${site ? `<p style="margin:24px 0"><a href="${site}/admin/cafeterias" style="background:#387b4d;color:#fff;padding:12px 22px;border-radius:999px;text-decoration:none">Ver en el admin</a></p>` : ""}`,
    ),
  });
}

async function notifyCustomer(r: B2bRequest, pickup: string | null) {
  await sendEmail({
    to: r.contact.email,
    subject: `Recibimos tu pedido ${b2bLabel(r.number)} · Kaffa Love`,
    html: emailLayout(
      `Recibimos tu pedido ${b2bLabel(r.number)}`,
      `<p>Hola ${escapeHtml(r.contact.name.split(" ")[0])}, gracias por elegir nuestro café para ${escapeHtml(r.business.name)}.</p>
${summaryTable(r)}
<p>Entrega: ${r.delivery === "retiro" ? `retiro sin costo en ${escapeHtml(pickup ?? "nuestra tienda")}` : "despacho"}.</p>
<p>En un día hábil te confirmamos disponibilidad, fecha de entrega y los datos para la transferencia. Preparamos el pedido cuando recibimos el pago y te enviamos la factura electrónica.</p>
<p>Si tienes cualquier duda, responde este correo.</p>`,
    ),
  });
}
