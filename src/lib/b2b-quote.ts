import type { Grind } from "@/lib/catalog-types";
import type { ParcelSize } from "@/lib/shipping";
import { FREE_SHIPPING_REGION } from "@/lib/shipping";

/*
 * Venta a cafeterías (B2B): precio neto por kilo + IVA, con factura y pago por transferencia.
 * Se usa igual en el navegador (total en vivo del formulario) y en el servidor (precio que vale).
 *  - Precio por volumen cuando el pedido suma volumeKg o más (todos los cafés juntos).
 *  - Despacho gratis en la RM desde freeShippingKg; si no, la tarifa de Blue Express por talla.
 *  - Retiro en la tienda: sin costo.
 */

export type B2bPrice = { productId: string; netKg: number; netKgVolume: number };

export type B2bLine = { productId: string; kg: number; grind: Grind };

export type B2bTerms = { volumeKg: number; freeShippingKg: number; ivaPct: number; prices: B2bPrice[] };

/** Talla de Blue Express por peso: bolsas de 1 kg más ~200 g de caja */
export function b2bParcelSize(kg: number): ParcelSize {
  const real = kg + 0.2;
  return real <= 3 ? "s" : real <= 6 ? "m" : "l";
}

export type B2bQuote = {
  kg: number;
  volume: boolean;
  lines: (B2bLine & { netKg: number; netClp: number })[];
  productsNetClp: number;
  /** Despacho con IVA incluido (tarifa Blue Express); 0 si es gratis o retiro; null si no hay tarifa para esa región */
  shippingClp: number | null;
  freeShipping: boolean;
  ivaClp: number;
  totalClp: number;
};

/**
 * shippingFor(size) devuelve la tarifa con IVA de la región y comuna elegidas (o null si no hay).
 * Los kilos deben ser enteros: son bolsas de 1 kg.
 */
export function b2bQuote(
  terms: B2bTerms,
  lines: B2bLine[],
  delivery: "despacho" | "retiro",
  region: string,
  shippingFor: (size: ParcelSize) => number | null,
): B2bQuote {
  const valid = lines.filter((l) => l.kg > 0 && terms.prices.some((p) => p.productId === l.productId));
  const kg = valid.reduce((s, l) => s + l.kg, 0);
  const volume = kg >= terms.volumeKg;
  const priced = valid.map((l) => {
    const p = terms.prices.find((x) => x.productId === l.productId)!;
    const netKg = volume ? p.netKgVolume : p.netKg;
    return { ...l, netKg, netClp: netKg * l.kg };
  });
  const productsNetClp = priced.reduce((s, l) => s + l.netClp, 0);
  const freeShipping = delivery === "retiro" || (region === FREE_SHIPPING_REGION && kg >= terms.freeShippingKg);
  const shippingClp = !kg || freeShipping ? 0 : shippingFor(b2bParcelSize(kg));
  const ivaClp = Math.round((productsNetClp * terms.ivaPct) / 100);
  return {
    kg,
    volume,
    lines: priced,
    productsNetClp,
    shippingClp,
    freeShipping: delivery === "despacho" && freeShipping,
    ivaClp,
    totalClp: productsNetClp + ivaClp + (shippingClp ?? 0),
  };
}

/** RUT chileno con dígito verificador válido; devuelve el RUT con formato 12.345.678-9 o null */
export function normalizeRut(input: string): string | null {
  const clean = input.replace(/[^0-9kK]/g, "").toUpperCase();
  // Mínimo 7 dígitos antes del guion (1.000.000): un RUT más corto no es de una empresa ni de una persona real
  if (clean.length < 8 || clean.length > 9) return null;
  const body = clean.slice(0, -1);
  const dv = clean.slice(-1);
  if (!/^\d+$/.test(body)) return null;
  let sum = 0;
  let mul = 2;
  for (let i = body.length - 1; i >= 0; i--) {
    sum += Number(body[i]) * mul;
    mul = mul === 7 ? 2 : mul + 1;
  }
  const r = 11 - (sum % 11);
  const expected = r === 11 ? "0" : r === 10 ? "K" : String(r);
  if (dv !== expected) return null;
  return `${String(Number(body)).replace(/\B(?=(\d{3})+(?!\d))/g, ".")}-${dv}`;
}

/**
 * Formato del RUT mientras se escribe: deja solo números y K, y pone puntos y guion
 * («760864285» → «76.086.428-5»). El dígito verificador se revisa aparte (normalizeRut).
 */
export function formatRut(input: string): string {
  const clean = input.replace(/[^0-9kK]/g, "").toUpperCase().slice(0, 9);
  // La K solo puede ir al final
  const body = clean.slice(0, -1).replace(/K/g, "");
  const dv = clean.slice(-1);
  if (clean.length < 2) return clean;
  return `${body.replace(/\B(?=(\d{3})+(?!\d))/g, ".")}-${dv}`;
}
