import "server-only";
import type { DatabaseSync } from "node:sqlite";
import { createAdminClient } from "@/lib/supabase/admin";
import { PAID_STATUSES } from "@/lib/admin-data";
import { getStaffOrderIds } from "@/lib/profit";
import { CATEGORIES, getLedger } from "@/lib/expense-ledger";
import { getB2bRequests } from "@/lib/b2b";
import { isoToChileLocal } from "@/lib/format";

/*
 * Copia de solo lectura de los datos de la tienda para el Asistente del admin.
 * Se cargan las tablas permitidas, SIN datos de contacto (ni correos, ni teléfonos, ni calle),
 * en una base SQLite en memoria marcada como solo lectura. Claude consulta esa copia con SQL:
 * aunque una consulta saliera mal, nunca toca la base real. Se renueva cada 5 minutos y se precarga al abrir la página del Asistente.
 * Cuando el SQL Editor de Supabase vuelva a estar disponible se puede cambiar por la función
 * asistente_consulta (supabase/migrations/20261219000000_asistente_lectura.sql).
 */

type Col = [name: string, type: "TEXT" | "INTEGER" | "REAL", doc: string];
type Table = { name: string; doc: string; cols: Col[] };

/** Tablas y columnas de la copia: también es la documentación que recibe Claude */
export const TABLES: Table[] = [
  {
    name: "products",
    doc: "Catálogo (incluye productos ocultos como las bolsas de 1 kg para cafeterías)",
    cols: [
      ["id", "TEXT", ""],
      ["name", "TEXT", ""],
      ["slug", "TEXT", ""],
      ["type", "TEXT", "cafe | accesorio | promocion | preparado (bebidas de feria)"],
      ["price_clp", "INTEGER", "precio de venta al público con IVA"],
      ["cost_clp", "INTEGER", "costo unitario neto actual (NULL si falta); en promociones es NULL: ver bundle_items"],
      ["stock", "INTEGER", "solo vale si track_stock = 1. Las promociones no llevan stock propio (stock 0): su disponibilidad es la de sus productos en bundle_items"],
      ["track_stock", "INTEGER", "1 si controla stock"],
      ["low_stock_threshold", "INTEGER", ""],
      ["visible_online", "INTEGER", "1 si se ve en la tienda"],
      ["active", "INTEGER", ""],
      ["origin", "TEXT", "origen del café"],
      ["process", "TEXT", ""],
      ["variety", "TEXT", ""],
      ["weight_g", "INTEGER", ""],
      ["created_at_cl", "TEXT", ""],
    ],
  },
  { name: "bundle_items", doc: "Productos que componen cada promoción", cols: [["bundle_id", "TEXT", "products.id de la promoción"], ["product_id", "TEXT", ""], ["quantity", "INTEGER", ""]] },
  {
    name: "orders",
    doc: "Pedidos online y ventas de feria",
    cols: [
      ["id", "TEXT", ""],
      ["number", "INTEGER", "se muestra como #00123"],
      ["channel", "TEXT", "online | feria"],
      ["status", "TEXT", "pendiente_pago | pagado | rechazado | expirado | en_preparacion | despachado | listo_retiro | entregado | cancelado"],
      ["is_paid", "INTEGER", `1 si es una venta pagada (status en ${PAID_STATUSES.join(", ")})`],
      ["staff_purchase", "INTEGER", "1 si es compra del equipo a precio costo: NO es venta a clientes, exclúyela de ventas y utilidad"],
      ["source", "TEXT", "canal de llegada del pedido online: directo, instagram, google, meta, qr_feria, cafeteria, etc."],
      ["customer_id", "TEXT", ""],
      ["fair_session_id", "TEXT", "jornada de feria"],
      ["delivery", "TEXT", "despacho | retiro | presencial (feria)"],
      ["commune", "TEXT", "comuna del despacho"],
      ["region", "TEXT", "región del despacho"],
      ["subtotal_clp", "INTEGER", "productos, con IVA"],
      ["shipping_clp", "INTEGER", "despacho cobrado al cliente"],
      ["total_clp", "INTEGER", "subtotal + despacho"],
      ["paid_with_mercadopago", "INTEGER", "0 = transferencia u otro medio"],
      ["created_at_cl", "TEXT", ""],
      ["paid_at_cl", "TEXT", ""],
    ],
  },
  {
    name: "order_items",
    doc: "Productos de cada pedido",
    cols: [
      ["order_id", "TEXT", ""],
      ["product_id", "TEXT", ""],
      ["product_name", "TEXT", "nombre al momento de la venta"],
      ["unit_price_clp", "INTEGER", "con IVA"],
      ["quantity", "INTEGER", ""],
      ["grind", "TEXT", "grano | fina | media | gruesa (solo cafés)"],
    ],
  },
  {
    name: "customers",
    doc: "Clientes (sin correo ni teléfono)",
    cols: [
      ["id", "TEXT", ""],
      ["name", "TEXT", ""],
      ["has_account", "INTEGER", "1 si creó cuenta"],
      ["marketing_consent", "INTEGER", "1 si acepta recibir novedades"],
      ["source", "TEXT", "tienda | prestashop (cliente de la tienda anterior)"],
      ["created_at_cl", "TEXT", ""],
    ],
  },
  { name: "addresses", doc: "Direcciones guardadas: solo comuna y región", cols: [["customer_id", "TEXT", ""], ["commune", "TEXT", ""], ["region", "TEXT", ""]] },
  {
    name: "fair_sessions",
    doc: "Jornadas de feria",
    cols: [
      ["id", "TEXT", ""],
      ["name", "TEXT", ""],
      ["location", "TEXT", ""],
      ["opened_at_cl", "TEXT", ""],
      ["closed_at_cl", "TEXT", ""],
      ["point_total_clp", "INTEGER", "total informado por el Point de Mercado Pago al cerrar"],
    ],
  },
  {
    name: "stock_movements",
    doc: "Entradas y salidas de stock",
    cols: [
      ["product_id", "TEXT", ""],
      ["delta", "INTEGER", "positivo entra, negativo sale"],
      ["reason", "TEXT", "pedido | liberacion | compra | ajuste | migracion | inicio_jornada"],
      ["order_id", "TEXT", ""],
      ["note", "TEXT", ""],
      ["created_at_cl", "TEXT", ""],
    ],
  },
  {
    name: "events",
    doc: "Historial de hechos del negocio (sin datos de contacto). Tipos frecuentes: vista_producto, agrego_carrito, inicio_checkout, checkout_salida (se fue del pago sin pagar: $.paso datos/entrega/region/comuna/direccion/regalo/listo, $.entrega, $.region, $.envio mostrado, $.total; desde el 19-12-2026), checkout_error (respuesta del formulario al apretar Pagar: $.errores), pago_iniciado, pedido_creado, pago_confirmado, estado_cambiado, venta_feria, cuenta_creada, pedido_b2b, tarea_*",
    cols: [
      ["type", "TEXT", ""],
      ["entity", "TEXT", "order, product, customer…"],
      ["entity_id", "TEXT", ""],
      ["data", "TEXT", "JSON: usa json_extract(data, '$.clave'). En vista_producto y agrego_carrito el producto está en $.product_id (no en entity_id) y el canal de llegada en $.fuente; $.aid identifica al visitante anónimo"],
      ["created_at_cl", "TEXT", ""],
    ],
  },
  { name: "product_reviews", doc: "Reseñas de productos", cols: [["product_id", "TEXT", ""], ["rating", "INTEGER", "1 a 5"], ["comment", "TEXT", ""], ["status", "TEXT", "pendiente | publicada | rechazada"], ["created_at_cl", "TEXT", ""]] },
  {
    name: "expenses",
    doc: "Libro de gastos (pagos de Mercado Pago clasificados, desde nov 2026). Las recargas de saldo de Meta aparecen como Publicidad, pero el gasto real en anuncios por período está en la herramienta reporte (net.current.meta.spend): úsala para preguntas de publicidad",
    cols: [
      ["date_cl", "TEXT", ""],
      ["amount_clp", "INTEGER", ""],
      ["category", "TEXT", `${CATEGORIES.join(", ")}. «No es gasto» y «Por clasificar» no son gastos del negocio`],
      ["detail", "TEXT", "comercio o descripción"],
      ["source", "TEXT", "pago | transferencia"],
    ],
  },
  {
    name: "b2b_requests",
    doc: "Pedidos de cafeterías (kaffalove.cl/cafeterias); precios netos, sin datos de contacto",
    cols: [
      ["number", "INTEGER", "se muestra como C-001"],
      ["created_at_cl", "TEXT", ""],
      ["status", "TEXT", "nueva | confirmada | despachada | entregada | descartada"],
      ["business_name", "TEXT", "razón social de la cafetería"],
      ["commune", "TEXT", ""],
      ["region", "TEXT", ""],
      ["delivery", "TEXT", "despacho | retiro"],
      ["kg", "INTEGER", ""],
      ["net_clp", "INTEGER", "productos, neto"],
      ["total_clp", "INTEGER", "con IVA y despacho"],
      ["order_number", "INTEGER", "pedido de la tienda creado al pagar (NULL si no)"],
    ],
  },
];

/** Descripción de las tablas para el mensaje de sistema */
export const SCHEMA_DOC = TABLES.map(
  (t) => `${t.name} — ${t.doc}\n${t.cols.map(([n, ty, d]) => `  ${n} ${ty}${d ? ` — ${d}` : ""}`).join("\n")}`,
).join("\n\n");

const cl = (iso: string | null | undefined) => (iso ? isoToChileLocal(iso).replace("T", " ") : null);
const b = (v: unknown) => (v ? 1 : 0);
/** Claves de eventos que podrían traer datos de contacto o correos del equipo */
const SCRUB = new Set(["email", "correo", "telefono", "phone", "rut", "a", "por", "contacto", "contact"]);

function scrub(data: unknown): unknown {
  if (Array.isArray(data)) return data.map(scrub);
  if (data && typeof data === "object") {
    return Object.fromEntries(Object.entries(data).filter(([k]) => !SCRUB.has(k.toLowerCase())).map(([k, v]) => [k, scrub(v)]));
  }
  return typeof data === "string" && /@[\w-]+\./.test(data) ? "[correo]" : data;
}

/** Todas las filas de una tabla, de a 1000 */
async function all<T>(table: string, columns: string): Promise<T[]> {
  const db = createAdminClient();
  const out: T[] = [];
  for (let page = 0; page < 100; page++) {
    const { data, error } = await db.from(table).select(columns).range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(`No se pudo leer ${table}: ${error.message}`);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

type Row = Record<string, unknown>;

async function loadRows(): Promise<Record<string, Row[]>> {
  const [products, costs, bundles, orders, items, customers, addresses, fairs, moves, events, reviews, ledger, b2b] = await Promise.all([
    all<Row>("products", "id, name, slug, type, price_clp, stock, track_stock, low_stock_threshold, visible_online, active, origin, process, variety, weight_g, created_at"),
    all<Row>("product_costs", "product_id, cost_clp"),
    all<Row>("bundle_items", "bundle_id, product_id, quantity"),
    all<Row>("orders", "id, number, channel, status, customer_id, fair_session_id, delivery, shipping_address, subtotal_clp, shipping_clp, total_clp, mp_payment_id, created_at, paid_at"),
    all<Row>("order_items", "order_id, product_id, product_name, unit_price_clp, quantity, grind"),
    all<Row>("customers", "id, name, auth_user_id, marketing_consent, source, created_at"),
    all<Row>("addresses", "customer_id, commune, region"),
    all<Row>("fair_sessions", "id, name, location, opened_at, closed_at, point_total_clp"),
    all<Row>("stock_movements", "product_id, delta, reason, order_id, note, created_at"),
    all<Row>("events", "type, entity, entity_id, data, created_at"),
    all<Row>("product_reviews", "product_id, rating, comment, status, created_at"),
    getLedger(),
    getB2bRequests(),
  ]);
  const cost = new Map(costs.map((c) => [c.product_id, c.cost_clp]));
  const staffIds = await getStaffOrderIds(orders.map((o) => String(o.id)));
  const sourceOf = new Map(events.filter((e) => e.type === "pedido_creado" && e.entity_id).map((e) => [e.entity_id, (e.data as Row | null)?.fuente ?? null]));

  return {
    products: products.map((p) => ({ ...p, cost_clp: cost.get(p.id) ?? null, track_stock: b(p.track_stock), visible_online: b(p.visible_online), active: b(p.active), created_at_cl: cl(p.created_at as string) })),
    bundle_items: bundles,
    orders: orders.map((o) => {
      const addr = (o.shipping_address ?? null) as Row | null;
      return {
        ...o,
        is_paid: b(PAID_STATUSES.includes(String(o.status))),
        staff_purchase: b(staffIds.has(String(o.id))),
        source: sourceOf.get(o.id) ?? null,
        commune: addr?.commune ?? null,
        region: addr?.region ?? null,
        paid_with_mercadopago: b(o.mp_payment_id),
        created_at_cl: cl(o.created_at as string),
        paid_at_cl: cl(o.paid_at as string | null),
      };
    }),
    order_items: items,
    customers: customers.map((c) => ({ ...c, has_account: b(c.auth_user_id), marketing_consent: b(c.marketing_consent), created_at_cl: cl(c.created_at as string) })),
    addresses,
    fair_sessions: fairs.map((f) => ({ ...f, opened_at_cl: cl(f.opened_at as string), closed_at_cl: cl(f.closed_at as string | null) })),
    stock_movements: moves.map((m) => ({ ...m, created_at_cl: cl(m.created_at as string) })),
    events: events.map((e) => ({ ...e, data: JSON.stringify(scrub(e.data ?? {})), created_at_cl: cl(e.created_at as string) })),
    product_reviews: reviews.map((r) => ({ ...r, created_at_cl: cl(r.created_at as string) })),
    expenses: ledger.entries.map((e) => ({ date_cl: cl(e.date), amount_clp: e.amountClp, category: e.category, detail: e.detail, source: e.source })),
    b2b_requests: b2b.map((r) => ({
      number: r.number,
      created_at_cl: cl(r.createdAt),
      status: r.status,
      business_name: r.business.name,
      commune: r.business.commune,
      region: r.business.region,
      delivery: r.delivery,
      kg: r.quote.kg,
      net_clp: r.quote.productsNetClp,
      total_clp: r.quote.totalClp,
      order_number: r.orderNumber ?? null,
    })),
  };
}

async function build(): Promise<DatabaseSync> {
  const { DatabaseSync } = await import("node:sqlite");
  const rows = await loadRows();
  const db = new DatabaseSync(":memory:");
  for (const t of TABLES) {
    db.exec(`CREATE TABLE ${t.name} (${t.cols.map(([n, ty]) => `${n} ${ty}`).join(", ")})`);
    const insert = db.prepare(`INSERT INTO ${t.name} VALUES (${t.cols.map(() => "?").join(", ")})`);
    db.exec("BEGIN");
    for (const r of rows[t.name] ?? []) {
      insert.run(...t.cols.map(([n]) => {
        const v = r[n];
        if (v === undefined || v === null) return null;
        if (typeof v === "boolean") return v ? 1 : 0;
        if (typeof v === "number" || typeof v === "string") return v;
        return JSON.stringify(v);
      }));
    }
    db.exec("COMMIT");
  }
  // Desde aquí la copia no acepta escrituras
  db.exec("PRAGMA query_only = ON");
  return db;
}

let cached: { db: DatabaseSync; at: number } | null = null;
let loading: Promise<DatabaseSync> | null = null;
const TTL = 5 * 60_000;

/** Copia vigente (se recarga si tiene más de 5 minutos) */
export async function getSnapshot(): Promise<{ db: DatabaseSync; loadedAt: number }> {
  if (cached && Date.now() - cached.at < TTL) return { db: cached.db, loadedAt: cached.at };
  loading ??= build().finally(() => (loading = null));
  const db = await loading;
  // Claude puede pedir varias consultas a la vez: todas esperan la misma carga, y solo la
  // primera reemplaza la copia. La anterior se cierra un minuto después, cuando ya nadie la usa.
  if (cached?.db !== db) {
    const old = cached?.db;
    cached = { db, at: Date.now() };
    if (old) setTimeout(() => old.close(), 60_000).unref?.();
  }
  return { db, loadedAt: cached.at };
}

const MAX_ROWS = 150;

/** Ejecuta una consulta SELECT sobre la copia. Devuelve filas (máx. 150) o un error legible. */
export async function runQuery(sql: string): Promise<{ rows: Row[]; truncated: boolean } | { error: string }> {
  const q = sql.trim().replace(/;\s*$/, "");
  if (!/^(select|with)\b/i.test(q)) return { error: "Solo se permiten consultas SELECT (o WITH … SELECT)." };
  if (q.includes(";")) return { error: "Una sola consulta, sin punto y coma." };
  // Una recursión sin fin dejaría colgado el servidor
  if (/\brecursive\b/i.test(q)) return { error: "No se permiten consultas recursivas." };
  for (let attempt = 0; ; attempt++) {
    const { db } = await getSnapshot();
    try {
      const rows: Row[] = [];
      for (const r of db.prepare(q).iterate()) {
        if (rows.length >= MAX_ROWS) return { rows, truncated: true };
        rows.push({ ...(r as Row) });
      }
      return { rows, truncated: false };
    } catch (e) {
      const message = (e as Error).message;
      // Copia cerrada: se descarta y se vuelve a cargar una vez
      if (/not open/i.test(message) && attempt === 0) {
        if (cached?.db === db) cached = null;
        continue;
      }
      return { error: message };
    }
  }
}
