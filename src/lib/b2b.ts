import "server-only";
import { randomUUID } from "node:crypto";
import { cacheLife, cacheTag } from "next/cache";
import { downloadText, readConfigJson, writeConfigJson } from "@/lib/config-store";
import type { B2bLine, B2bPrice, B2bQuote } from "@/lib/b2b-quote";

/*
 * Venta a cafeterías (kaffalove.cl/cafeterias). Sin tablas nuevas: la configuración y las
 * solicitudes son JSON privados en Supabase Storage (config/).
 *  - config/b2b.json: precios por kilo de cada café y condiciones (se editan en Admin → Cafeterías)
 *  - config/b2b-solicitudes.json: pedidos que dejan las cafeterías (los confirma una persona:
 *    no reservan stock ni se cobran solos; se pagan por transferencia contra factura)
 */

const CONFIG = "b2b.json";
const REQUESTS = "b2b-solicitudes.json";

export type B2bConfig = {
  /** Muestra la página pública y acepta pedidos */
  active: boolean;
  /** Desde cuántos kilos por pedido rige el precio por volumen */
  volumeKg: number;
  /** Despacho gratis en la RM desde estos kilos */
  freeShippingKg: number;
  prices: B2bPrice[];
};

export const DEFAULT_B2B: B2bConfig = { active: false, volumeKg: 5, freeShippingKg: 5, prices: [] };

/** Configuración pública (precios y condiciones): en caché; se renueva al guardar en el admin */
export async function getB2bConfig(): Promise<B2bConfig> {
  "use cache";
  cacheLife("hours");
  cacheTag("b2b");
  const text = await downloadText("config", CONFIG);
  return text === null ? DEFAULT_B2B : { ...DEFAULT_B2B, ...(JSON.parse(text) as Partial<B2bConfig>) };
}

export async function saveB2bConfig(c: B2bConfig) {
  await writeConfigJson(CONFIG, c);
}

export type B2bStatus = "nueva" | "confirmada" | "despachada" | "entregada" | "descartada";

export const B2B_STATUS: Record<B2bStatus, { label: string; tone: "ok" | "wait" | "bad" | "info" }> = {
  nueva: { label: "Nueva", tone: "wait" },
  confirmada: { label: "Confirmada", tone: "info" },
  despachada: { label: "Despachada", tone: "info" },
  entregada: { label: "Entregada", tone: "ok" },
  descartada: { label: "Descartada", tone: "bad" },
};

export type B2bRequest = {
  id: string;
  /** Correlativo visible (C-001, C-002…) */
  number: number;
  createdAt: string;
  status: B2bStatus;
  business: { name: string; rut: string; giro: string; address: string; commune: string; region: string };
  contact: { name: string; email: string; phone: string };
  delivery: "despacho" | "retiro";
  /** Dirección de entrega si es distinta a la de facturación */
  deliveryAddress: string;
  pickupId: string | null;
  lines: (B2bLine & { name: string; netKg: number; netClp: number })[];
  quote: Pick<B2bQuote, "kg" | "volume" | "productsNetClp" | "shippingClp" | "freeShipping" | "ivaClp" | "totalClp">;
  notes: string;
  /** Cambios de estado (quién y cuándo) */
  history: { at: string; status: B2bStatus; by: string }[];
  /** Cafetería aprobada que la envió con su sesión iniciada */
  customerId?: string;
  /** Pedido de la tienda creado al recibir la transferencia (desde ahí sigue en Admin → Pedidos) */
  orderId?: string;
  orderNumber?: number;
};

export const b2bLabel = (n: number) => `C-${String(n).padStart(3, "0")}`;

export async function getB2bRequests(): Promise<B2bRequest[]> {
  return readConfigJson<B2bRequest[]>(REQUESTS, []);
}

export async function addB2bRequest(r: Omit<B2bRequest, "id" | "number" | "createdAt" | "status" | "history">): Promise<B2bRequest> {
  const all = await getB2bRequests();
  const now = new Date().toISOString();
  const req: B2bRequest = {
    ...r,
    id: randomUUID(),
    number: all.reduce((m, x) => Math.max(m, x.number), 0) + 1,
    createdAt: now,
    status: "nueva",
    history: [{ at: now, status: "nueva", by: r.contact.email }],
  };
  await writeConfigJson(REQUESTS, [...all, req]);
  return req;
}

export async function setB2bStatus(id: string, status: B2bStatus, by: string) {
  const all = await getB2bRequests();
  const r = all.find((x) => x.id === id);
  if (!r) throw new Error("No se encontró la solicitud.");
  if (r.status === status) return r;
  r.status = status;
  r.history.push({ at: new Date().toISOString(), status, by });
  await writeConfigJson(REQUESTS, all);
  return r;
}

/** Pedidos del mismo correo en las últimas 24 horas (freno a envíos repetidos o abuso) */
export async function recentRequestsFrom(email: string) {
  const since = Date.now() - 86400_000;
  return (await getB2bRequests()).filter((r) => r.contact.email === email && new Date(r.createdAt).getTime() > since).length;
}

/** Marca la solicitud con el pedido creado para ella (y la deja confirmada) */
export async function linkB2bOrder(id: string, orderId: string, orderNumber: number, by: string) {
  const all = await getB2bRequests();
  const r = all.find((x) => x.id === id);
  if (!r) throw new Error("No se encontró la solicitud.");
  r.orderId = orderId;
  r.orderNumber = orderNumber;
  if (r.status === "nueva") {
    r.status = "confirmada";
    r.history.push({ at: new Date().toISOString(), status: "confirmada", by });
  }
  await writeConfigJson(REQUESTS, all);
}
