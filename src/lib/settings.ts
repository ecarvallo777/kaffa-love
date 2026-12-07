import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { downloadText } from "@/lib/config-store";
import { REGIONES } from "@/lib/chile";
import { freeShippingApplies, rateFor, ratePrice, type CommuneRate, type ParcelSize, type ShippingBox } from "@/lib/shipping";

/*
 * Configuración de la tienda que se edita desde la administración.
 * Se guarda como un archivo JSON privado en Supabase Storage, así no
 * requiere cambios en la base de datos.
 */

export type ShippingRate = {
  region: string;
  /** Tarifa paquete S (hasta 3 kg): la general */
  priceClp: number;
  /** Tarifa paquete XS (hasta 0,5 kg): solo si alguna caja es talla XS. null = se usa la S */
  priceXsClp?: number | null;
  /** Tarifas M (hasta 6 kg) y L (hasta 20 kg), por peso real o volumétrico (ver src/lib/shipping.ts) */
  priceMClp?: number | null;
  priceLClp?: number | null;
  days: string;
  enabled: boolean;
};

export type Settings = {
  shippingRates: ShippingRate[];
  /** Comunas con tarifa propia (otra zona de Blue Express que su región) */
  communeRates: CommuneRate[];
  /** Cajas en que se despacha y la talla con que las cobra Blue Express (ver src/lib/shipping.ts) */
  boxes: ShippingBox[];
  /** Despacho gratis en la RM desde este subtotal (null = nunca). Ver freeShippingApplies */
  freeShippingFromClp: number | null;
  contactEmail: string;
  contactPhone: string;
  instagram: string;
  /** Días para devolver accesorios sin uso */
  returnDays: number;
  /** IVA incluido en los precios (%) */
  ivaPct: number;
  /** Comisión de Mercado Pago Point en ferias (% sobre lo cobrado) */
  mpFeriaPct: number;
  /** Comisión de Mercado Pago Checkout Pro en la tienda online (% sobre lo cobrado) */
  mpTiendaPct: number;
  /** Correo automático al vencer un carrito sin pago (solo a quien aceptó novedades) */
  emailAbandonedCart: boolean;
  /** Correo automático de recompra después de comprar café (solo a quien aceptó novedades) */
  emailRepurchase: boolean;
  /** Días después de la compra para el correo de recompra */
  repurchaseDays: number;
  /** Correo pidiendo una reseña una semana después de comprar (solo a quien aceptó novedades) */
  emailReview: boolean;
  /** Enlace para dejar la reseña (perfil de empresa en Google); sin enlace no se envía */
  reviewUrl: string;
  /** % de descuento en la primera compra online para quien llega por el QR de feria (0 = sin descuento) */
  welcomePct: number;
};

const BUCKET = "config";
const FILE = "settings.json";

/** Zona "Extremo" de Blue Express (norte grande y extremo sur) */
const EXTREME_REGIONS = new Set<string>([
  "Arica y Parinacota",
  "Tarapacá",
  "Antofagasta",
  "Aysén del General Carlos Ibáñez del Campo",
  "Magallanes y de la Antártica Chilena",
]);

/** Tarifario pyme de Blue Express por zona, entrega a domicilio desde Santiago (IVA incluido) */
const BX_TARIFF = {
  santiago: { xs: 3100, s: 4200, m: 4800, l: 5400 },
  centro: { xs: 4300, s: 5600, m: 7300, l: 9200 },
  extremo: { xs: 5200, s: 9500, m: 14500, l: 17000 },
};
const zoneOf = (region: string) => (region === "Metropolitana de Santiago" ? "santiago" : EXTREME_REGIONS.has(region) ? "extremo" : "centro");

export const DEFAULT_SETTINGS: Settings = {
  // Valores de partida: el administrador debe confirmarlos antes de vender
  // Tarifario pyme de Blue Express, entrega a domicilio desde Santiago (IVA incluido)
  shippingRates: REGIONES.map((region) => {
    const zone = zoneOf(region);
    return {
      region,
      priceXsClp: BX_TARIFF[zone].xs,
      priceClp: BX_TARIFF[zone].s,
      priceMClp: BX_TARIFF[zone].m,
      priceLClp: BX_TARIFF[zone].l,
      days: zone === "santiago" ? "1 a 3 días hábiles" : "2 a 5 días hábiles",
      enabled: true,
    };
  }),
  // Provincia de Palena: zona Extremo en el mapa del tarifario (Chiloé y el resto de Los Lagos son Centro)
  communeRates: ["Chaitén", "Futaleufú", "Hualaihué", "Palena"].map((commune) => ({
    commune,
    priceXsClp: BX_TARIFF.extremo.xs,
    priceClp: BX_TARIFF.extremo.s,
    priceMClp: BX_TARIFF.extremo.m,
    priceLClp: BX_TARIFF.extremo.l,
  })),
  // Cajas de la tienda. La grande da 3,0 kg volumétricos, justo en el límite: el cotizador de Blue Express
  // la cobra como S (confirmado el 01-12-2026)
  boxes: [
    { name: "Caja chica", lengthCm: 25, widthCm: 15, heightCm: 12, size: "s" },
    { name: "Caja plana (autoarmable)", lengthCm: 30, widthCm: 25, heightCm: 10, size: "s" },
    { name: "Caja grande", lengthCm: 30, widthCm: 20, heightCm: 20, size: "s" },
  ],
  freeShippingFromClp: null,
  contactEmail: "",
  contactPhone: "",
  instagram: "https://instagram.com/kaffaloveroasters11.11",
  returnDays: 10,
  ivaPct: 19,
  // Sin valor por defecto: se ingresan desde la administración según el contrato con Mercado Pago
  mpFeriaPct: 0,
  mpTiendaPct: 0,
  emailAbandonedCart: true,
  emailRepurchase: true,
  // Una bolsa de 250 g dura unas 2 a 3 semanas
  repurchaseDays: 18,
  emailReview: true,
  reviewUrl: "",
  welcomePct: 10,
};

export async function getSettings(): Promise<Settings> {
  "use cache";
  cacheLife("hours");
  cacheTag("settings");

  // Si la lectura falla se lanza el error: así no queda en caché la configuración por defecto
  const text = await downloadText(BUCKET, FILE);
  if (text === null) return DEFAULT_SETTINGS;
  const saved = JSON.parse(text) as Partial<Settings>;
  const merged = { ...DEFAULT_SETTINGS, ...saved };
  // Configuraciones guardadas antes de las tallas M y L: se completan con el tarifario de su zona
  merged.shippingRates = merged.shippingRates.map((r) => ({
    ...r,
    priceMClp: r.priceMClp ?? BX_TARIFF[zoneOf(r.region)].m,
    priceLClp: r.priceLClp ?? BX_TARIFF[zoneOf(r.region)].l,
  }));
  merged.communeRates = merged.communeRates.map((c) => {
    // Sin talla M guardada: se deduce la zona por su tarifa S
    const zone = (Object.keys(BX_TARIFF) as (keyof typeof BX_TARIFF)[]).find((z) => BX_TARIFF[z].s === c.priceClp);
    return { ...c, priceMClp: c.priceMClp ?? (zone ? BX_TARIFF[zone].m : null), priceLClp: c.priceLClp ?? (zone ? BX_TARIFF[zone].l : null) };
  });
  return merged;
}

export async function saveSettings(settings: Settings) {
  const db = createAdminClient();
  const body = new Blob([JSON.stringify(settings, null, 2)], { type: "application/json" });
  let { error } = await db.storage.from(BUCKET).upload(FILE, body, { upsert: true });
  if (error && /not found/i.test(error.message)) {
    await db.storage.createBucket(BUCKET, { public: false });
    ({ error } = await db.storage.from(BUCKET).upload(FILE, body, { upsert: true }));
  }
  if (error) throw new Error(`No se pudo guardar la configuración: ${error.message}`);
}

export function shippingQuote(settings: Settings, region: string, commune: string, subtotalClp: number, size: ParcelSize = "s") {
  const regionRate = settings.shippingRates.find((r) => r.region === region && r.enabled);
  if (!regionRate) return null;
  const rate = rateFor(regionRate, commune, settings.communeRates);
  const free = freeShippingApplies(settings.freeShippingFromClp, region, subtotalClp);
  return {
    service: `Despacho a domicilio (${rate.days})`,
    priceClp: free ? 0 : ratePrice(rate, size),
    days: rate.days,
    free,
  };
}
