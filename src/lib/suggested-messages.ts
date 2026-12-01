import "server-only";
import { randomUUID } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { readConfigJson, writeConfigJson } from "@/lib/config-store";
import { logEvent } from "@/lib/events";

/*
 * Mensajes sugeridos a clientes (Admin → Ventas → Mensajes). Claude los deja preparados cuando
 * recomienda hablarle a un cliente; el equipo los revisa, los edita si quiere y los envía desde su
 * propio WhatsApp con un toque (enlace wa.me con el texto). Nada se envía solo.
 * Estado en config/mensajes-sugeridos.json.
 */

const FILE = "mensajes-sugeridos.json";

export type MessageStatus = "pendiente" | "enviado" | "descartado";
export type SuggestedMessage = {
  id: string;
  customerId: string;
  orderId: string | null;
  /** Por qué se sugiere (lo ve solo el equipo) */
  reason: string;
  text: string;
  status: MessageStatus;
  createdAt: string;
  createdBy: string;
  doneAt?: string;
  doneBy?: string;
};

const read = () => readConfigJson<SuggestedMessage[]>(FILE, []);

export async function addSuggestedMessage(input: { customerId: string; orderId?: string | null; reason: string; text: string; by: string }) {
  const list = await read();
  const m: SuggestedMessage = {
    id: randomUUID(),
    customerId: input.customerId,
    orderId: input.orderId ?? null,
    reason: input.reason.trim().slice(0, 300),
    text: input.text.trim().slice(0, 2000),
    status: "pendiente",
    createdAt: new Date().toISOString(),
    createdBy: input.by,
  };
  await writeConfigJson(FILE, [m, ...list].slice(0, 300));
  return m;
}

export async function setMessageStatus(id: string, status: MessageStatus, by: string, text?: string) {
  const list = await read();
  const m = list.find((x) => x.id === id);
  if (!m) throw new Error("No encontramos el mensaje.");
  m.status = status;
  m.doneAt = new Date().toISOString();
  m.doneBy = by;
  if (text?.trim()) m.text = text.trim().slice(0, 2000);
  await writeConfigJson(FILE, list);
  await logEvent(status === "enviado" ? "whatsapp_enviado" : "whatsapp_descartado", "customer", m.customerId, { motivo: m.reason, pedido_id: m.orderId, por: by });
}

/** Número de Chile en formato internacional para wa.me (solo dígitos), o null si no sirve */
export function waNumber(phone: string | null | undefined) {
  let d = (phone ?? "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 9 && d.startsWith("9")) d = `56${d}`;
  if (d.length === 8) d = `569${d}`;
  return /^56\d{9}$/.test(d) ? d : null;
}

export type MessageView = SuggestedMessage & { customerName: string | null; phone: string | null; wa: string | null; orderNumber: number | null };

export async function listSuggestedMessages(): Promise<MessageView[]> {
  const list = await read();
  if (!list.length) return [];
  const db = createAdminClient();
  const [{ data: customers }, { data: orders }] = await Promise.all([
    db.from("customers").select("id, name, phone").in("id", [...new Set(list.map((m) => m.customerId))]),
    db.from("orders").select("id, number").in("id", list.map((m) => m.orderId).filter((x): x is string => !!x).concat("00000000-0000-0000-0000-000000000000")),
  ]);
  return list.map((m) => {
    const c = customers?.find((x) => x.id === m.customerId);
    return { ...m, customerName: c?.name ?? null, phone: c?.phone ?? null, wa: waNumber(c?.phone), orderNumber: orders?.find((o) => o.id === m.orderId)?.number ?? null };
  });
}
