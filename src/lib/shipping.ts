import type { ProductType } from "@/lib/catalog-types";

/*
 * Tamaño del paquete para Blue Express (tarifario pyme, https://www.blue.cl/docs/enviar/tarifario-pyme.pdf).
 * Blue Express cobra por el mayor entre el peso real y el peso volumétrico (largo × ancho × alto en
 * cm / 4.000) y define los tamaños por ese peso:
 *   XS hasta 0,5 kg · S hasta 3 kg · M hasta 6 kg · L hasta 20 kg
 * Excepción: 1 bolsa de café sola va como XS (así lo acepta Blue Express hoy).
 * El volumen de la caja se estima con las medidas de cada producto (Admin → Productos) más un
 * margen por la caja y el relleno; si un producto no tiene medidas, se usa un valor por tipo.
 * Se usa igual en el navegador (carrito, checkout) y en el servidor (precio final).
 */

export const XS_MAX_BAGS = 1;
const VOLUMETRIC_DIVISOR = 4000;
/** La caja y el relleno ocupan más que los productos juntos */
const PACKING_FACTOR = 1.3;
/** Peso de la caja y el relleno */
const PACKAGING_G = 200;

export type ParcelSize = "xs" | "s" | "m" | "l";
export const PARCEL_LABEL: Record<ParcelSize, string> = { xs: "XS", s: "S", m: "M", l: "L" };

/** Peso y medidas de un producto (desde la ficha; pueden faltar) */
export type Dimensions = { weight_g?: number | null; length_cm?: number | null; width_cm?: number | null; height_cm?: number | null };
type PackProduct = Dimensions & { id: string; type: ProductType };

/** Valores por tipo cuando un producto no tiene peso o medidas */
const DEFAULTS: Record<ProductType, { g: number; cm3: number }> = {
  cafe: { g: 300, cm3: 20 * 12 * 7 },
  accesorio: { g: 500, cm3: 18 * 15 * 15 },
  promocion: { g: 0, cm3: 0 }, // se calcula con sus productos
  preparado: { g: 300, cm3: 10 * 10 * 12 },
};

function unit(p: PackProduct) {
  const d = DEFAULTS[p.type];
  const cm3 = p.length_cm && p.width_cm && p.height_cm ? p.length_cm * p.width_cm * p.height_cm : d.cm3;
  return { g: p.weight_g ?? d.g, cm3 };
}

export type ParcelItem = { type: ProductType; qty: number; g: number; cm3: number };

/** Líneas de un carrito o pedido → unidades a empacar (las promociones se abren en sus productos) */
export function parcelItems(
  lines: { productId: string; qty: number }[],
  products: PackProduct[],
  bundleItems: { bundle_id: string; product_id: string; quantity: number }[],
): ParcelItem[] {
  const out: ParcelItem[] = [];
  for (const l of lines) {
    const p = products.find((x) => x.id === l.productId);
    if (!p) {
      out.push({ type: "accesorio", qty: l.qty, ...{ g: DEFAULTS.accesorio.g, cm3: DEFAULTS.accesorio.cm3 } });
      continue;
    }
    if (p.type === "promocion") {
      for (const b of bundleItems.filter((x) => x.bundle_id === p.id)) {
        const c = products.find((x) => x.id === b.product_id);
        const u = c ? unit(c) : { g: DEFAULTS.accesorio.g, cm3: DEFAULTS.accesorio.cm3 };
        out.push({ type: c?.type ?? "accesorio", qty: l.qty * b.quantity, ...u });
      }
    } else out.push({ type: p.type, qty: l.qty, ...unit(p) });
  }
  return out;
}

/** Peso que cobra Blue Express (kg): el mayor entre el real y el volumétrico */
export function billableKg(items: ParcelItem[]) {
  const realKg = (items.reduce((s, i) => s + i.g * i.qty, 0) + PACKAGING_G) / 1000;
  const volumeKg = (items.reduce((s, i) => s + i.cm3 * i.qty, 0) * PACKING_FACTOR) / VOLUMETRIC_DIVISOR;
  return Math.max(realKg, volumeKg);
}

export function parcelSize(items: ParcelItem[]): ParcelSize {
  const onlyCoffee = items.length > 0 && items.every((i) => i.type === "cafe");
  const bags = items.reduce((s, i) => s + i.qty, 0);
  if (onlyCoffee && bags <= XS_MAX_BAGS) return "xs";
  const kg = billableKg(items);
  return kg <= 3 ? "s" : kg <= 6 ? "m" : "l";
}

export type SizedRate = { priceClp: number; priceXsClp?: number | null; priceMClp?: number | null; priceLClp?: number | null };

/** Tarifa según el tamaño; si falta la de un tamaño, se usa la siguiente disponible */
export function ratePrice(rate: SizedRate, size: ParcelSize) {
  if (size === "xs") return rate.priceXsClp || rate.priceClp;
  if (size === "m") return rate.priceMClp || rate.priceLClp || rate.priceClp;
  if (size === "l") return rate.priceLClp || rate.priceMClp || rate.priceClp;
  return rate.priceClp;
}

/**
 * Comunas que Blue Express cobra con la tarifa de otra zona (por ejemplo, la
 * provincia de Palena es zona Extremo aunque Los Lagos sea Centro).
 */
export type CommuneRate = { commune: string; priceXsClp: number | null; priceClp: number; priceMClp?: number | null; priceLClp?: number | null };

export const normalizeCommune = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** La tarifa de la región, reemplazada por la de la comuna si tiene una propia */
export function rateFor<R extends SizedRate>(rate: R, commune: string, communeRates: CommuneRate[]): R {
  const key = normalizeCommune(commune);
  const c = key ? communeRates.find((x) => normalizeCommune(x.commune) === key) : undefined;
  return c ? { ...rate, priceClp: c.priceClp, priceXsClp: c.priceXsClp, priceMClp: c.priceMClp ?? null, priceLClp: c.priceLClp ?? null } : rate;
}
