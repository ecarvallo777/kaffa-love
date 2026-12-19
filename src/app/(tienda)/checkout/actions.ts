"use server";

import { cookies, headers } from "next/headers";
import { createOnlineOrder, type CheckoutInput } from "@/lib/orders";
import { startPayment } from "@/lib/payments";
import { CONSENT_COOKIE, saveAttribution } from "@/lib/marketing/meta-pixel";
import { metaClickWithin, normalizeSource } from "@/lib/source";
import { removeCheckoutDrafts, saveCheckoutDraft } from "@/lib/checkout-drafts";

export type PlaceOrderResult =
  | { ok: true; redirectTo: string }
  | { ok: false; errors: string[]; code?: "bienvenida_usada" };

export async function placeOrder(input: CheckoutInput): Promise<PlaceOrderResult> {
  try {
    const jar = await cookies();
    // Atribución de 7 días: si este navegador tocó un anuncio de Meta hace menos de 7 días, la compra
    // cuenta para el anuncio aunque ahora haya vuelto escribiendo la dirección (como Meta: clic de 7 días)
    if (normalizeSource(input.source) !== "anuncio_meta" && jar.get(CONSENT_COOKIE)?.value === "si" && metaClickWithin(jar.get("_fbc")?.value)) {
      input = { ...input, source: "anuncio_meta" };
    }
    const order = await createOnlineOrder(input);
    if (!order.ok) return order;
    // Ya hay pedido: si no lo paga, el recordatorio sale por el pedido (no por el carrito guardado)
    await removeCheckoutDrafts(input.email).catch((e) => console.error("[checkout] carrito guardado:", (e as Error).message));

    // Anuncios de Meta: solo si aceptó las cookies de publicidad en la tienda
    if (jar.get(CONSENT_COOKIE)?.value === "si") {
      const h = await headers();
      await saveAttribution(order.orderId, {
        fbp: jar.get("_fbp")?.value ?? null,
        fbc: jar.get("_fbc")?.value ?? null,
        ua: h.get("user-agent")?.slice(0, 400) ?? null,
        ip: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      });
    }

    const payment = await startPayment(order.orderId);
    // Si el pago no pudo iniciarse, la página del pedido ofrece reintentar
    return { ok: true, redirectTo: payment.ok ? payment.url : `/pedido/${order.orderId}` };
  } catch (e) {
    console.error("[checkout]", (e as Error).message);
    return { ok: false, errors: ["Tuvimos un problema al crear tu pedido. Intenta de nuevo en un momento."] };
  }
}

// Límite simple por IP en memoria (por instancia): 10 guardados por minuto
const draftHits = new Map<string, { n: number; reset: number }>();

/**
 * Carrito con correo para el recordatorio si se va sin pagar (src/lib/checkout-drafts.ts).
 * Solo con la casilla de novedades marcada; desmarcarla borra lo guardado.
 */
export async function saveCheckoutDraftAction(input: { email: string; name: string; marketing: boolean; lines: { productId: string; grind: string | null; qty: number }[] }) {
  try {
    const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
    const now = Date.now();
    const h = draftHits.get(ip);
    if (!h || h.reset < now) {
      if (draftHits.size > 5000) draftHits.clear();
      draftHits.set(ip, { n: 1, reset: now + 60_000 });
    } else if (++h.n > 10) return;
    if (!input?.marketing) await removeCheckoutDrafts(String(input?.email ?? ""));
    else await saveCheckoutDraft({ email: String(input.email ?? ""), name: String(input.name ?? ""), items: input.lines });
  } catch (e) {
    // Nunca debe molestar a quien está comprando
    console.error("[checkout] guardar carrito:", (e as Error).message);
  }
}
