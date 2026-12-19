import "server-only";
import { randomUUID } from "node:crypto";
import { readConfigJson, writeConfigJson } from "@/lib/config-store";
import type { Grind } from "@/lib/catalog-types";

/*
 * Carritos con correo que no llegaron a pedido (Storage config/carritos-pendientes.json).
 * El correo de carrito abandonado sale cuando se crea un pedido que no se paga; si alguien escribe
 * su correo en el pago y se va sin enviar el formulario, no existe pedido. Para recordarle su carrito
 * igual, el formulario guarda aquí el correo, el nombre y los productos, solo si la casilla
 * «Quiero recibir novedades» está marcada.
 * Minimización (Ley 21.719): uno por correo, se borra al crear el pedido, al darse de baja, al
 * suprimir sus datos o a los 7 días.
 */

const FILE = "carritos-pendientes.json";
const KEEP_DAYS = 7;
const MAX = 300;
const DAY = 86400_000;

export type DraftItem = { productId: string; qty: number; grind: Grind | null };
export type CheckoutDraft = {
  id: string;
  email: string;
  name: string;
  items: DraftItem[];
  /** Última vez que se guardó (el recordatorio sale una hora después) */
  at: string;
  /** Recordatorio enviado: se conserva por 7 días para no volver a escribirle */
  sentAt?: string;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f-]{36}$/i;
const GRINDS = new Set<string>(["grano", "fina", "media", "gruesa"] satisfies Grind[]);

async function readAll() {
  const all = await readConfigJson<CheckoutDraft[]>(FILE, []);
  const cutoff = Date.now() - KEEP_DAYS * DAY;
  return all.filter((d) => new Date(d.sentAt ?? d.at).getTime() > cutoff);
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export function cleanDraftItems(items: unknown): DraftItem[] {
  if (!Array.isArray(items)) return [];
  return items
    .slice(0, 30)
    .map((i) => i as Partial<DraftItem>)
    .filter((i) => typeof i.productId === "string" && UUID.test(i.productId) && Number.isInteger(i.qty) && i.qty! > 0 && i.qty! < 100)
    .map((i) => ({ productId: i.productId!, qty: i.qty!, grind: typeof i.grind === "string" && GRINDS.has(i.grind) ? (i.grind as Grind) : null }));
}

/** Guarda (o reemplaza) el carrito de ese correo. Devuelve false si los datos no sirven */
export async function saveCheckoutDraft(input: { email: string; name: string; items: unknown }) {
  const email = normalizeEmail(input.email ?? "");
  const items = cleanDraftItems(input.items);
  if (!EMAIL_RE.test(email) || email.length > 120 || !items.length) return false;
  const all = await readAll();
  const prev = all.find((d) => d.email === email);
  const next: CheckoutDraft = {
    id: prev?.id ?? randomUUID(),
    email,
    name: String(input.name ?? "").trim().slice(0, 80),
    items,
    at: new Date().toISOString(),
    // Si ya se le recordó esta semana, no se le vuelve a escribir
    ...(prev?.sentAt ? { sentAt: prev.sentAt } : {}),
  };
  const rest = all.filter((d) => d.email !== email);
  await writeConfigJson(FILE, [...rest, next].slice(-MAX));
  return true;
}

/** Borra el carrito guardado de ese correo (pedido creado, baja de novedades o supresión de datos) */
export async function removeCheckoutDrafts(email: string) {
  const e = normalizeEmail(email ?? "");
  if (!e) return;
  const all = await readConfigJson<CheckoutDraft[]>(FILE, []);
  if (!all.some((d) => d.email === e)) return;
  await writeConfigJson(
    FILE,
    all.filter((d) => d.email !== e),
  );
}

export async function getCheckoutDraft(id: string) {
  if (!UUID.test(id)) return null;
  return (await readAll()).find((d) => d.id === id) ?? null;
}

/** Carritos para recordar: guardados hace 1 a 48 horas y sin recordatorio enviado */
export async function dueCheckoutDrafts(now = Date.now()) {
  return (await readAll()).filter((d) => {
    const age = now - new Date(d.at).getTime();
    return !d.sentAt && age >= 3600_000 && age <= 48 * 3600_000;
  });
}

/** Marca enviados (o descartados) los recordatorios; también purga los vencidos */
export async function markCheckoutDrafts(ids: string[], now = new Date()) {
  if (!ids.length) return;
  const all = await readAll();
  const set = new Set(ids);
  await writeConfigJson(
    FILE,
    all.map((d) => (set.has(d.id) ? { ...d, sentAt: now.toISOString() } : d)),
  );
}
