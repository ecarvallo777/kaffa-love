import type { ProductType } from "@/lib/catalog-types";

/*
 * Tamaño del paquete para Blue Express (tarifario pyme, https://www.blue.cl/docs/enviar/tarifario-pyme.pdf).
 * Blue Express cobra por el mayor entre el peso real y el volumétrico (largo × ancho × alto en cm / 4.000)
 * y define las tallas por ese peso: XS hasta 0,5 kg · S hasta 3 kg · M hasta 6 kg · L hasta 20 kg.
 *
 * Como la tienda despacha en pocas cajas (Admin → Configuración → Cajas), lo que se cobra es la talla
 * de la caja: se elige la más chica en que caben los productos (cada uno con sus medidas de la ficha,
 * o un tamaño por tipo si no las tiene) y se usa la talla configurada para esa caja.
 * También 1 bolsa de café sola: aun en sobre, su grosor la deja en S (decisión del 01-12-2026).
 * Se usa igual en el navegador (carrito, checkout) y en el servidor (precio final).
 */

export const VOLUMETRIC_DIVISOR = 4000;

/** Página pública de seguimiento de Blue Express para un número de envío */
export const bxTrackingUrl = (tracking: string) => `https://www.blue.cl/enviar/seguimiento?n_seguimiento=${encodeURIComponent(tracking.trim())}`;

/*
 * Despacho gratis: solo en la Región Metropolitana (decisión del 07-12-2026: a regiones el envío
 * se come casi toda la utilidad). El monto mínimo se configura en Admin → Configuración.
 */
export const FREE_SHIPPING_REGION = "Metropolitana de Santiago";
export const freeShippingApplies = (fromClp: number | null, region: string, subtotalClp: number) =>
  fromClp !== null && region === FREE_SHIPPING_REGION && subtotalClp >= fromClp;
/** Parte de la caja que se puede llenar con productos (el resto es relleno y holgura) */
const FILL = 0.85;

export type ParcelSize = "xs" | "s" | "m" | "l";
export const PARCEL_SIZES: ParcelSize[] = ["xs", "s", "m", "l"];
export const PARCEL_LABEL: Record<ParcelSize, string> = { xs: "XS", s: "S", m: "M", l: "L" };
/** Peso máximo de cada talla (kg) */
const SIZE_MAX_KG: Record<ParcelSize, number> = { xs: 0.5, s: 3, m: 6, l: 20 };

/** Caja de despacho y la talla con que la cobra Blue Express */
export type ShippingBox = { name: string; lengthCm: number; widthCm: number; heightCm: number; size: ParcelSize };

/** Talla que corresponde a una caja por su peso volumétrico (sugerencia al configurarla) */
export function suggestedBoxSize(b: Pick<ShippingBox, "lengthCm" | "widthCm" | "heightCm">): ParcelSize {
  const kg = (b.lengthCm * b.widthCm * b.heightCm) / VOLUMETRIC_DIVISOR;
  return kg <= SIZE_MAX_KG.xs ? "xs" : kg <= SIZE_MAX_KG.s ? "s" : kg <= SIZE_MAX_KG.m ? "m" : "l";
}

/** Peso y medidas de un producto (desde la ficha; pueden faltar) */
export type Dimensions = { weight_g?: number | null; length_cm?: number | null; width_cm?: number | null; height_cm?: number | null };
type PackProduct = Dimensions & { id: string; type: ProductType };

/**
 * Accesorio grande sin medidas: son los que pueden llenar la caja grande, así que sin medidas el aviso
 * de «no cabe» no es confiable. Lo chico (tazas, filtros, balanza, café) siempre cabe: basta el estimado.
 */
const LARGE_ACCESSORY = /tetera|chemex|mokka|moka|prensa|v60|cafetera|hervidor|molino/i;
export const missingDimensions = (p: Dimensions & { type: ProductType; name: string }) =>
  p.type === "accesorio" && LARGE_ACCESSORY.test(p.name) && !(p.length_cm && p.width_cm && p.height_cm);

/** Valores por tipo cuando un producto no tiene peso o medidas */
const DEFAULTS: Record<ProductType, { g: number; dims: [number, number, number] }> = {
  cafe: { g: 300, dims: [20, 12, 7] },
  // Un accesorio chico (taza, filtros): los grandes deben tener sus medidas en la ficha
  accesorio: { g: 400, dims: [15, 12, 10] },
  promocion: { g: 0, dims: [0, 0, 0] }, // se calcula con sus productos
  preparado: { g: 300, dims: [12, 10, 10] },
};

/** Una unidad a empacar: peso (g) y medidas ordenadas de mayor a menor (cm) */
export type ParcelItem = { type: ProductType; qty: number; g: number; dims: [number, number, number] };

const sorted = (d: number[]) => [...d].sort((a, b) => b - a) as [number, number, number];

function unit(p: PackProduct) {
  const d = DEFAULTS[p.type];
  const dims = p.length_cm && p.width_cm && p.height_cm ? sorted([p.length_cm, p.width_cm, p.height_cm]) : d.dims;
  return { g: p.weight_g ?? d.g, dims };
}

/** Líneas de un carrito o pedido → unidades a empacar (las promociones se abren en sus productos) */
export function parcelItems(
  lines: { productId: string; qty: number }[],
  products: PackProduct[],
  bundleItems: { bundle_id: string; product_id: string; quantity: number }[],
): ParcelItem[] {
  const fallback = { g: DEFAULTS.accesorio.g, dims: DEFAULTS.accesorio.dims };
  const out: ParcelItem[] = [];
  for (const l of lines) {
    const p = products.find((x) => x.id === l.productId);
    if (!p) {
      out.push({ type: "accesorio", qty: l.qty, ...fallback });
    } else if (p.type === "promocion") {
      for (const b of bundleItems.filter((x) => x.bundle_id === p.id)) {
        const c = products.find((x) => x.id === b.product_id);
        out.push({ type: c?.type ?? "accesorio", qty: l.qty * b.quantity, ...(c ? unit(c) : fallback) });
      }
    } else out.push({ type: p.type, qty: l.qty, ...unit(p) });
  }
  return out;
}

/** Caben los productos en la caja: el más grande entra (girándolo) y el volumen total deja espacio al relleno */
function fits(items: ParcelItem[], box: ShippingBox) {
  const b = sorted([box.lengthCm, box.widthCm, box.heightCm]);
  if (items.some((i) => i.dims[0] > b[0] || i.dims[1] > b[1] || i.dims[2] > b[2])) return false;
  const volume = items.reduce((s, i) => s + i.dims[0] * i.dims[1] * i.dims[2] * i.qty, 0);
  return volume <= b[0] * b[1] * b[2] * FILL;
}

export type Package = { size: ParcelSize; box: ShippingBox | null; /** No cupo en ninguna caja: revisar a mano */ oversize: boolean };

/**
 * Caja y talla de un pedido: la caja más chica en que cabe todo; la talla es la de la caja, salvo que
 * el peso real la supere. Sin cajas configuradas se usa el peso de los productos (mínimo S).
 */
export function choosePackage(items: ParcelItem[], boxes: ShippingBox[]): Package {
  const realKg = items.reduce((s, i) => s + i.g * i.qty, 0) / 1000 + 0.2;
  const bySize = (s: ParcelSize) => PARCEL_SIZES.find((x) => PARCEL_SIZES.indexOf(x) >= PARCEL_SIZES.indexOf(s) && realKg <= SIZE_MAX_KG[x]) ?? "l";
  const candidates = [...boxes].sort((a, b) => a.lengthCm * a.widthCm * a.heightCm - b.lengthCm * b.widthCm * b.heightCm);
  const box = candidates.find((b) => fits(items, b)) ?? null;
  if (box) return { size: bySize(box.size), box, oversize: false };
  // No cupo: la caja más grande (o varias), se cobra L y se avisa en el pedido
  return { size: boxes.length ? "l" : bySize("s"), box: candidates.at(-1) ?? null, oversize: boxes.length > 0 };
}

export function parcelSize(items: ParcelItem[], boxes: ShippingBox[]): ParcelSize {
  return choosePackage(items, boxes).size;
}

export type SizedRate = { priceClp: number; priceXsClp?: number | null; priceMClp?: number | null; priceLClp?: number | null };

/** Tarifa según la talla; si falta la de una talla, se usa la siguiente disponible */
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
