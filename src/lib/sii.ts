import "server-only";
import https from "node:https";
import tls from "node:tls";
import fs from "node:fs";
import crypto from "node:crypto";
import { readConfigJson, writeConfigJson } from "@/lib/config-store";

/*
 * Registro de Compras y Ventas (RCV) del SII, solo lectura.
 * Inicia sesión con el certificado digital de la empresa (como el navegador al entrar con certificado)
 * y consulta los servicios internos de la página del RCV: no es una API oficial, así que si el SII
 * cambia su página la sincronización falla y se informa en Admin → Compras (respaldo: el CSV del RCV).
 * Nunca envía, acepta ni firma nada.
 *
 * Variables: SII_CERT_BASE64 (el .pfx en base64; en Vercel) o SII_CERT_PATH (ruta local al .pfx),
 * SII_CERT_PASSWORD y SII_RUT_EMPRESA (RUT de la empresa con guion).
 * El .pfx debe tener cifrado moderno (AES): los exportados por Windows con cifrado antiguo (RC2/3DES)
 * no los lee Node; se convierten con openssl (pasos en docs/PRODUCCION.md).
 *
 * Se guarda en config/sii-rcv.json: un resumen por período (mes) y el estado del F29 de cada mes.
 */

const STORE = "sii-rcv.json";
const RCV = "https://www4.sii.cl/consdcvinternetui/services/data/facadeService";
/** Día del mes siguiente en que vence el F29 (declaración por internet con documentos electrónicos) */
export const F29_DUE_DAY = 20;

export type RcvDoc = {
  tipo: number;
  rut: string;
  razonSocial: string;
  folio: string;
  /** AAAA-MM-DD */
  fecha: string;
  recepcion: string;
  neto: number;
  exento: number;
  iva: number;
  total: number;
};

export type RcvSalesRow = { tipo: number; nombre: string; docs: number; neto: number; exento: number; iva: number; total: number };

export type RcvMonth = {
  /** AAAA-MM */
  period: string;
  compras: RcvDoc[];
  /** Facturas recibidas aún sin aceptar ni reclamar (el SII las acepta solas a los 8 días) */
  pendientes: RcvDoc[];
  ventas: RcvSalesRow[];
  syncedAt: string;
};

/** Mercadería: se sube a Compras (stock y costo). Gasto: no se sube; queda en su categoría del libro de gastos */
export type DocKind = { kind: "mercaderia" } | { kind: "gasto"; category: string };

export type F29Mark = {
  presentedAt: string;
  folio: string | null;
  amountClp: number | null;
  /** Remanente de crédito para el mes siguiente (línea 77 del F29): manda sobre el calculado */
  remanenteClp: number | null;
  by: string;
  markedAt: string;
};

type Store = {
  months: Record<string, RcvMonth>;
  f29: Record<string, F29Mark>;
  /** Tasa de PPM (% sobre las ventas netas), la que indica el SII o el contador */
  ppmPct?: number | null;
  /** Qué es cada factura del RCV: por proveedor ("rut:<rut sin dv>") o por documento ("doc:<rut>|<tipo>|<folio>") */
  kinds?: Record<string, DocKind>;
  syncedAt: string | null;
  lastError: string | null;
};
export type SiiStore = Store;

export const DOC_TYPES: Record<number, string> = {
  33: "Factura",
  34: "Factura exenta",
  46: "Factura de compra",
  56: "Nota de débito",
  61: "Nota de crédito",
  39: "Boleta",
  41: "Boleta exenta",
  48: "Comprobante de pago electrónico",
};
/** Las notas de crédito restan */
export const docSign = (tipo: number) => (tipo === 61 ? -1 : 1);

export function siiConfigured() {
  return !!(process.env.SII_CERT_BASE64 || process.env.SII_CERT_PATH) && !!process.env.SII_CERT_PASSWORD && !!process.env.SII_RUT_EMPRESA;
}

export async function getSiiStore(): Promise<Store> {
  return readConfigJson<Store>(STORE, { months: {}, f29: {}, syncedAt: null, lastError: null });
}

/** "76.123.456-K" → "76123456" (sin dígito verificador, para comparar) */
export const rutBody = (rut: string | null | undefined) => (rut ?? "").replace(/[^0-9kK-]/g, "").split("-")[0].replace(/[kK]$/, "");

const ddmmyyyy = (s: string) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s ?? "");
  return m ? `${m[3]}-${m[2]}-${m[1]}` : "";
};

/** Sesión en el SII con el certificado: cookies propias y peticiones HTTPS con certificado de cliente */
class SiiSession {
  private agent: https.Agent;
  private jar = new Map<string, string>();
  constructor() {
    const pfx = process.env.SII_CERT_BASE64 ? Buffer.from(process.env.SII_CERT_BASE64, "base64") : fs.readFileSync(process.env.SII_CERT_PATH!);
    try {
      // Valida el archivo y la clave ahora, con un mensaje claro, y no en la primera petición
      tls.createSecureContext({ pfx, passphrase: process.env.SII_CERT_PASSWORD });
    } catch (e) {
      throw new Error(`No se pudo leer el certificado (¿clave incorrecta o cifrado antiguo?): ${(e as Error).message}`);
    }
    this.agent = new https.Agent({ pfx, passphrase: process.env.SII_CERT_PASSWORD, keepAlive: true });
  }

  request(url: string, opts: { method?: string; body?: string; headers?: Record<string, string> } = {}) {
    return new Promise<{ status: number; location?: string; body: string }>((resolve, reject) => {
      const u = new URL(url);
      const cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
      const r = https.request(
        {
          hostname: u.hostname,
          path: u.pathname + u.search,
          method: opts.method ?? "GET",
          agent: this.agent,
          timeout: 30_000,
          headers: {
            "User-Agent": "Mozilla/5.0",
            ...(cookie ? { Cookie: cookie } : {}),
            ...(opts.body ? { "Content-Length": String(Buffer.byteLength(opts.body)) } : {}),
            ...opts.headers,
          },
        },
        (res) => {
          for (const c of res.headers["set-cookie"] ?? []) {
            const [kv] = c.split(";");
            const i = kv.indexOf("=");
            if (i > 0) this.jar.set(kv.slice(0, i).trim(), kv.slice(i + 1));
          }
          let d = "";
          res.setEncoding("utf8");
          res.on("data", (x) => (d += x));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, location: res.headers.location, body: d }));
        },
      );
      r.on("timeout", () => r.destroy(new Error("El SII no respondió a tiempo.")));
      r.on("error", reject);
      if (opts.body) r.write(opts.body);
      r.end();
    });
  }

  async login() {
    let url = "https://herculesr.sii.cl/cgi_AUT2000/CAutInicio.cgi?https://misiir.sii.cl/cgi_misii/siihome.cgi";
    let r = await this.request(url, {
      method: "POST",
      body: "referencia=https%3A%2F%2Fmisiir.sii.cl%2Fcgi_misii%2Fsiihome.cgi",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
    for (let n = 0; r.location && n < 8; n++) {
      url = new URL(r.location, url).toString();
      r = await this.request(url);
    }
    if (!this.jar.has("TOKEN")) throw new Error("El SII no aceptó el certificado (no entregó sesión). Revisa que el certificado esté vigente.");
  }

  async rcv<T>(fn: string, data: Record<string, unknown>): Promise<{ code: number; data: T | null }> {
    const r = await this.request(`${RCV}/${fn}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/plain, */*", Origin: "https://www4.sii.cl", Referer: "https://www4.sii.cl/consdcvinternetui/" },
      body: JSON.stringify({
        metaData: { namespace: `cl.sii.sdi.lob.diii.consdcv.data.api.interfaces.FacadeService/${fn}`, conversationId: this.jar.get("TOKEN"), transactionId: crypto.randomUUID(), page: null },
        data,
      }),
    });
    if (r.status !== 200) throw new Error(`El RCV del SII respondió ${r.status} en ${fn}.`);
    let j: { respEstado?: { codRespuesta?: number }; data?: T };
    try {
      j = JSON.parse(r.body);
    } catch {
      throw new Error(`El RCV del SII no devolvió datos en ${fn}.`);
    }
    // 0 = con datos, 3 = sin datos para el período
    const code = j.respEstado?.codRespuesta ?? -1;
    if (code !== 0 && code !== 3) throw new Error(`El RCV del SII respondió con el código ${code} en ${fn}.`);
    return { code, data: code === 0 ? (j.data ?? null) : null };
  }
}

type ResumenRow = { rsmnTipoDocInteger: number; dcvNombreTipoDoc: string; rsmnTotDoc: number; rsmnMntNeto: number; rsmnMntExe: number; rsmnMntIVA: number; rsmnMntTotal: number };
type DetalleRow = { detRutDoc: number; detDvDoc: string; detRznSoc: string; detNroDoc: number; detFchDoc: string; detFecRecepcion: string; detMntNeto: number; detMntExe: number; detMntIVA: number; detMntTotal: number };

async function readMonth(s: SiiSession, period: string): Promise<RcvMonth> {
  const [rut, dv] = process.env.SII_RUT_EMPRESA!.replace(/\./g, "").toUpperCase().split("-");
  const base = { rutEmisor: rut, dvEmisor: dv, ptributario: period.replace("-", "") };
  const docs = async (estadoContab: "REGISTRO" | "PENDIENTE") => {
    const res = await s.rcv<ResumenRow[]>("getResumen", { ...base, estadoContab, operacion: "COMPRA", busquedaInicial: true });
    const out: RcvDoc[] = [];
    for (const row of res.data ?? []) {
      if (!row.rsmnTotDoc) continue;
      const det = await s.rcv<DetalleRow[]>("getDetalleCompra", { ...base, codTipoDoc: row.rsmnTipoDocInteger, operacion: "COMPRA", estadoContab });
      for (const d of det.data ?? [])
        out.push({
          tipo: row.rsmnTipoDocInteger,
          rut: `${d.detRutDoc}-${d.detDvDoc}`,
          razonSocial: d.detRznSoc,
          folio: String(d.detNroDoc),
          fecha: ddmmyyyy(d.detFchDoc),
          recepcion: d.detFecRecepcion,
          neto: d.detMntNeto ?? 0,
          exento: d.detMntExe ?? 0,
          iva: d.detMntIVA ?? 0,
          total: d.detMntTotal ?? 0,
        });
    }
    return out;
  };
  const ventas = await s.rcv<ResumenRow[]>("getResumen", { ...base, estadoContab: "REGISTRO", operacion: "VENTA", busquedaInicial: true });
  return {
    period,
    compras: await docs("REGISTRO"),
    pendientes: await docs("PENDIENTE"),
    ventas: (ventas.data ?? [])
      .filter((r) => r.rsmnTotDoc)
      .map((r) => ({ tipo: r.rsmnTipoDocInteger, nombre: DOC_TYPES[r.rsmnTipoDocInteger] ?? r.dcvNombreTipoDoc, docs: r.rsmnTotDoc, neto: r.rsmnMntNeto ?? 0, exento: r.rsmnMntExe ?? 0, iva: r.rsmnMntIVA ?? 0, total: r.rsmnMntTotal ?? 0 })),
    syncedAt: new Date().toISOString(),
  };
}

/** AAAA-MM de una fecha, en Chile */
export const periodOf = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit" }).format(d).slice(0, 7);
export const prevPeriod = (p: string) => {
  const [y, m] = p.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};
export const nextPeriod = (p: string) => {
  const [y, m] = p.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export const periodLabel = (p: string, withYear = true) => `${MONTHS[Number(p.slice(5, 7)) - 1]}${withYear ? ` ${p.slice(0, 4)}` : ""}`;

/** Lee del SII los períodos indicados (por defecto el mes en curso y el anterior) y los guarda */
export async function syncRcv(periods?: string[]) {
  if (!siiConfigured()) return { configured: false as const };
  const store = await getSiiStore();
  const list = periods ?? [prevPeriod(periodOf()), periodOf()];
  try {
    const s = new SiiSession();
    await s.login();
    for (const p of list) store.months[p] = await readMonth(s, p);
    store.syncedAt = new Date().toISOString();
    store.lastError = null;
    await writeConfigJson(STORE, store);
    return { configured: true as const, periods: list, docs: list.reduce((n, p) => n + store.months[p].compras.length, 0) };
  } catch (e) {
    store.lastError = (e as Error).message;
    await writeConfigJson(STORE, store).catch(() => {});
    throw e;
  }
}

/** Tarea periódica: una vez al día desde las 6:00 de Chile */
export async function dailyRcvSync(now = new Date()) {
  if (!siiConfigured()) return null;
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Santiago", hour: "numeric", hourCycle: "h23" }).format(now));
  if (hour < 6) return null;
  const { syncedAt } = await getSiiStore();
  if (syncedAt && now.getTime() - new Date(syncedAt).getTime() < 20 * 3600_000) return null;
  return syncRcv();
}

export async function markF29(period: string, mark: F29Mark | null) {
  const store = await getSiiStore();
  if (mark) store.f29[period] = mark;
  else delete store.f29[period];
  await writeConfigJson(STORE, store);
}

/* ---------- F29: estado y borrador ---------- */

export type F29State = "presentado" | "pendiente" | "por_vencer" | "vencido";

/** Fecha de vencimiento (AAAA-MM-DD) del F29 de un período */
export const f29Due = (period: string) => `${nextPeriod(period)}-${String(F29_DUE_DAY).padStart(2, "0")}`;

/** Período cuyo F29 corresponde declarar ahora: el mes anterior */
export const currentF29Period = (now = new Date()) => prevPeriod(periodOf(now));

export function f29Status(period: string, store: Store, today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date())) {
  const due = f29Due(period);
  const mark = store.f29[period] ?? null;
  const daysLeft = Math.round((new Date(`${due}T12:00:00Z`).getTime() - new Date(`${today}T12:00:00Z`).getTime()) / 86400_000);
  const state: F29State = mark ? "presentado" : daysLeft < 0 ? "vencido" : daysLeft <= 3 ? "por_vencer" : "pendiente";
  return { period, due, daysLeft, state, mark };
}

/** IVA débito y crédito del período según el RCV (las notas de crédito restan) */
export function f29Draft(month: RcvMonth | undefined) {
  if (!month) return null;
  const debito = month.ventas.reduce((s, r) => s + docSign(r.tipo) * r.iva, 0);
  const credito = month.compras.reduce((s, d) => s + docSign(d.tipo) * d.iva, 0);
  const ventasNetas = month.ventas.reduce((s, r) => s + docSign(r.tipo) * (r.neto + r.exento), 0);
  return { debito, credito, ventasNetas, diferencia: debito - credito };
}

export async function setPpmPct(pct: number | null) {
  const store = await getSiiStore();
  store.ppmPct = pct;
  await writeConfigJson(STORE, store);
}

/**
 * Remanente de crédito fiscal que llega al período: el anotado en el F29 del mes anterior (línea 77)
 * o, si no se anotó, el calculado encadenando los meses del RCV desde el primero leído (que parte en 0).
 * No incluye el reajuste por UTM.
 */
export function remanenteFor(period: string, store: Store, depth = 0): { clp: number; source: "f29" | "calculado" | "sin_datos" } {
  const prev = prevPeriod(period);
  const mark = store.f29[prev];
  if (mark?.remanenteClp != null) return { clp: mark.remanenteClp, source: "f29" };
  const prevMonth = store.months[prev];
  if (!prevMonth || depth > 36) return { clp: 0, source: "sin_datos" };
  const d = f29Draft(prevMonth)!;
  const before = remanenteFor(prev, store, depth + 1);
  return { clp: Math.max(0, before.clp - d.diferencia), source: "calculado" };
}

/** Borrador del F29 de un período: IVA (con remanente) y PPM */
export function f29Summary(period: string, store: Store) {
  const draft = f29Draft(store.months[period]);
  if (!draft) return null;
  const rem = remanenteFor(period, store);
  const iva = draft.diferencia - rem.clp;
  const ppm = store.ppmPct ? Math.round((draft.ventasNetas * store.ppmPct) / 100) : null;
  const ivaAPagar = Math.max(0, iva);
  return {
    ...draft,
    remanenteAnterior: rem.clp,
    remanenteSource: rem.source,
    ivaAPagar,
    remanenteSiguiente: Math.max(0, -iva),
    ppm,
    total: ivaAPagar + (ppm ?? 0),
  };
}

/* ---------- Mercadería o gasto ---------- */

/** Proveedores conocidos que nunca son mercadería */
const DEFAULT_KINDS: Record<string, DocKind> = {
  // Mercado Pago Operadora: factura las comisiones
  "76516950": { kind: "gasto", category: "Comisiones y bancos" },
};

export const docKey = (d: Pick<RcvDoc, "rut" | "tipo" | "folio">) => `doc:${rutBody(d.rut)}|${d.tipo}|${d.folio}`;

/** Lo decidido para la factura, para su proveedor, o el valor conocido; null si falta clasificarla */
export function kindFor(d: Pick<RcvDoc, "rut" | "tipo" | "folio">, store: Store): { kind: DocKind; source: "documento" | "proveedor" | "conocido" } | null {
  const k = store.kinds ?? {};
  const doc = k[docKey(d)];
  if (doc) return { kind: doc, source: "documento" };
  const sup = k[`rut:${rutBody(d.rut)}`];
  if (sup) return { kind: sup, source: "proveedor" };
  const def = DEFAULT_KINDS[rutBody(d.rut)];
  return def ? { kind: def, source: "conocido" } : null;
}

/** Guarda qué es una factura; con `remember`, vale para todas las de ese proveedor (y se borra la excepción del documento) */
export async function setDocKind(d: Pick<RcvDoc, "rut" | "tipo" | "folio">, kind: DocKind, remember: boolean) {
  const store = await getSiiStore();
  store.kinds ??= {};
  if (remember) {
    store.kinds[`rut:${rutBody(d.rut)}`] = kind;
    delete store.kinds[docKey(d)];
  } else store.kinds[docKey(d)] = kind;
  await writeConfigJson(STORE, store);
}

/** Recuerda el tipo de un proveedor (al registrar una factura de Compras como gasto o al aplicarla como mercadería) */
export async function rememberSupplierKind(rut: string | null | undefined, kind: DocKind) {
  if (!rutBody(rut)) return;
  const store = await getSiiStore();
  store.kinds ??= {};
  store.kinds[`rut:${rutBody(rut)}`] = kind;
  await writeConfigJson(STORE, store);
}
