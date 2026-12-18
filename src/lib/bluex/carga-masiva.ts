import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCatalog } from "@/lib/catalog";
import { getSettings } from "@/lib/settings";
import { choosePackage, normalizeCommune, parcelItems, PARCEL_LABEL } from "@/lib/shipping";
import { orderLabel } from "@/lib/orders";
import { BX_COMMUNES, BX_REGION, BX_TEMPLATE_BASE64 } from "@/lib/bluex/template";
import { fillXlsx, type CellValue } from "@/lib/bluex/xlsx";

/*
 * Carga masiva de Blue Express (Admin → Pedidos): los pedidos pagados con despacho que aún no tienen
 * número de seguimiento, en la plantilla oficial (máx. 50 por archivo). Se sube en la plataforma Pyme de
 * Blue Express, que crea los envíos y las etiquetas; después se anota el seguimiento en cada pedido.
 * Si el regalo va directo, los datos son los de quien recibe.
 */

const SHEET = "xl/worksheets/sheet1.xml";
const FIRST_ROW = 6;
const MAX_ROWS = 50;
/** Blue Express cubre hasta este valor sin seguro */
const COVER_CLP = 85000;

type Address = {
  street?: string;
  number?: string;
  apartment?: string | null;
  commune?: string;
  region?: string;
  notes?: string | null;
  recipient_name?: string;
  recipient_phone?: string;
};

type ShipOrder = {
  id: string;
  number: number;
  shipping_address: Address | null;
  customers: { name: string | null; email: string | null; phone: string | null } | null;
  order_items: { product_id: string; product_name: string; quantity: number; unit_price_clp: number }[];
};

export type BulkRow = { orderId: string; number: number; label: string; recipient: string; commune: string; size: string; warnings: string[]; cells: CellValue[] };

/** 56912345678 o 912345678 → el formato que pide la plantilla (56999999999) */
function phoneOf(raw: string | null | undefined) {
  const d = (raw ?? "").replace(/\D/g, "");
  if (/^569\d{8}$/.test(d)) return d;
  if (/^9\d{8}$/.test(d)) return `56${d}`;
  if (/^\d{8}$/.test(d)) return d;
  return d || null;
}

function communeOf(bxRegion: string | undefined, commune: string) {
  const list = (bxRegion && BX_COMMUNES[bxRegion]) || [];
  const n = normalizeCommune(commune);
  const hit = list.find((c) => normalizeCommune(c) === n) ?? (n === "santiago" ? list.find((c) => c === "Santiago Centro") : undefined);
  return hit ?? null;
}

export async function getShipmentsToCreate(): Promise<BulkRow[]> {
  const { data, error } = await createAdminClient()
    .from("orders")
    .select("id, number, shipping_address, customers (name, email, phone), order_items (product_id, product_name, quantity, unit_price_clp)")
    .eq("channel", "online")
    .eq("delivery", "despacho")
    .in("status", ["pagado", "en_preparacion"])
    .is("tracking_number", null)
    .order("created_at");
  if (error) throw new Error(error.message);
  const orders = (data ?? []) as unknown as ShipOrder[];
  if (!orders.length) return [];
  const [catalog, settings] = await Promise.all([getCatalog(), getSettings()]);
  // Productos que no están en el catálogo público (por ejemplo las bolsas de 1 kg para cafeterías): peso y medidas desde la base
  const missing = [...new Set(orders.flatMap((o) => o.order_items.map((i) => i.product_id)))].filter((id) => !catalog.products.some((p) => p.id === id));
  const { data: hidden } = missing.length
    ? await createAdminClient().from("products").select("id, type, weight_g, length_cm, width_cm, height_cm").in("id", missing)
    : { data: [] };
  const products = [...catalog.products, ...((hidden ?? []) as typeof catalog.products)];

  return orders.map((o) => {
    const a = o.shipping_address ?? {};
    const c = o.customers;
    const warnings: string[] = [];
    const fullName = (a.recipient_name || c?.name || "").trim().replace(/\s+/g, " ");
    const [first, ...rest] = fullName.split(" ");
    if (!rest.length) warnings.push("Falta el apellido: se puso un guion.");
    const phone = phoneOf(a.recipient_phone || c?.phone);
    if (!phone) warnings.push("Falta el teléfono.");
    const bxRegion = a.region ? BX_REGION[a.region] : undefined;
    if (!bxRegion) warnings.push(`Región no reconocida por Blue Express: ${a.region ?? "—"}.`);
    const commune = communeOf(bxRegion, a.commune ?? "");
    if (!commune) warnings.push(`Comuna «${a.commune ?? "—"}» no está en la lista de Blue Express: elígela en el archivo.`);
    const value = o.order_items.reduce((s, i) => s + i.unit_price_clp * i.quantity, 0);
    if (value > COVER_CLP) warnings.push(`Valor sobre ${COVER_CLP.toLocaleString("es-CL")}: sin seguro Blue Express cubre hasta ese monto (cambia Garantía a «Sí» si quieres asegurarlo).`);
    const pack = choosePackage(parcelItems(o.order_items.map((i) => ({ productId: i.product_id, qty: i.quantity })), products, catalog.bundleItems), settings.boxes);
    if (pack.oversize) warnings.push("No cabe en ninguna caja: revisa si va en dos paquetes.");
    const description = o.order_items.map((i) => `${i.quantity > 1 ? `${i.quantity}x ` : ""}${i.product_name}`).join(", ");

    // Columnas C a R de la plantilla
    const cells: CellValue[] = [
      first || null, // Nombre
      rest.join(" ") || "-", // Apellido
      phone ? Number(phone) : null, // Teléfono
      c?.email ?? null, // Correo (del comprador: quien recibe un regalo no deja correo)
      "Domicilio", // Tipo de entrega
      bxRegion ?? a.region ?? null, // Región
      commune ?? a.commune ?? null, // Comuna
      a.street ?? null, // Calle
      a.number ?? null, // Número
      a.apartment || null, // Depto / oficina
      [a.notes, `Pedido ${orderLabel(o.number)}`].filter(Boolean).join(" · "), // Referencia
      description.length > 120 ? `${description.slice(0, 117)}...` : description, // Contenido
      value, // Valor contenido
      "No", // Garantía
      null, // N° boleta / factura
      PARCEL_LABEL[pack.size], // Tamaño
    ];
    return {
      orderId: o.id,
      number: o.number,
      label: orderLabel(o.number),
      recipient: fullName,
      commune: commune ?? a.commune ?? "—",
      size: PARCEL_LABEL[pack.size],
      warnings,
      cells,
    };
  });
}

const COLS = "CDEFGHIJKLMNOPQR".split("");

/** Archivo de carga masiva con los primeros 50 pedidos por despachar */
export async function buildBulkFile() {
  const rows = (await getShipmentsToCreate()).slice(0, MAX_ROWS);
  const cells: Record<string, CellValue> = {};
  rows.forEach((r, i) => r.cells.forEach((v, j) => (cells[`${COLS[j]}${FIRST_ROW + i}`] = v)));
  const file = fillXlsx(Buffer.from(BX_TEMPLATE_BASE64, "base64"), SHEET, cells);
  return { file, rows };
}
