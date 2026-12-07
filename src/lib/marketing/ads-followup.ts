import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { readConfigJson, writeConfigJson } from "@/lib/config-store";
import { PAID_STATUSES } from "@/lib/admin-data";
import { getSettings } from "@/lib/settings";
import { clp } from "@/lib/catalog-utils";
import { emailLayout, escapeHtml, sendEmail } from "@/lib/email";
import { fmtDate } from "@/lib/format";
import { siteUrl } from "@/lib/env";

/*
 * Seguimiento de la campaña de anuncios de Meta: un correo a la tienda el día 3,
 * el día 7 y después cada lunes, con lo que trajo el anuncio según la tienda
 * (canal «anuncio_meta»: visitas, carritos, pagos iniciados, compras) y qué hacer.
 * El gasto es estimado con el presupuesto diario (la tienda no lee la cuenta publicitaria).
 * Estado en config/seguimiento-anuncios.json; la campaña se configura en Admin → Marketing.
 */

const FILE = "seguimiento-anuncios.json";
/** Campañas terminadas (para contar su gasto en los reportes de meses pasados) */
const HISTORY = "anuncios-historial.json";
const SOURCE = "anuncio_meta";

export type AdsCampaign = {
  startDate: string;
  dailyBudgetClp: number;
  sent: Record<string, string>;
  /** Último envío fallido (se reintenta cada hora) y su error */
  failedAt?: string;
  failedKind?: string;
  /** Gasto real según el Administrador de anuncios, anotado a mano; después se suma el presupuesto diario */
  actualSpend?: { clp: number; asOf: string };
  /** Todos los registros del gasto real acumulado, en orden (el último es actualSpend) */
  spendLog?: SpendReading[];
};

export type SpendReading = { clp: number; asOf: string };

/** Registros del gasto acumulado (las campañas anteriores a esta función solo tienen el último) */
export const spendReadings = (c: { actualSpend?: SpendReading; spendLog?: SpendReading[] }) => (c.spendLog?.length ? c.spendLog : c.actualSpend ? [c.actualSpend] : []);

export async function getAdsCampaign() {
  return readConfigJson<AdsCampaign | null>(FILE, null);
}

export async function setAdsCampaign(startDate: string, dailyBudgetClp: number, actualSpendClp?: number | null) {
  const prev = await getAdsCampaign();
  const same = prev && prev.startDate === startDate;
  // Una campaña nueva reemplaza a la anterior: la anterior queda en el historial hasta el día previo
  if (prev && !same) await archiveCampaign(prev, chileDate.format(new Date(dayStart(startDate).getTime() - 12 * 3600_000)));
  const next: AdsCampaign = { ...(same ? prev : {}), startDate, dailyBudgetClp, sent: same ? prev.sent : {} };
  // Un gasto real nuevo se agrega a los registros, fechado ahora (el mismo día reemplaza al registro de ese día).
  // Cada registro reparte solo lo gastado desde el anterior, así los meses ya registrados no cambian
  const log = same ? [...spendReadings(prev)] : [];
  if (actualSpendClp && actualSpendClp !== log.at(-1)?.clp) {
    const reading = { clp: actualSpendClp, asOf: new Date().toISOString() };
    const last = log.at(-1);
    if (last && chileDate.format(new Date(last.asOf)) === chileDate.format(new Date(reading.asOf))) log.pop();
    if (log.length && actualSpendClp < log.at(-1)!.clp)
      throw new Error(`El gasto real es acumulado: no puede ser menor que el registro anterior (${clp(log.at(-1)!.clp)}).`);
    log.push(reading);
  }
  if (log.length) {
    next.spendLog = log;
    next.actualSpend = log.at(-1);
  } else {
    delete next.spendLog;
    delete next.actualSpend;
  }
  await writeConfigJson(FILE, next);
}

export async function stopAdsCampaign() {
  const prev = await getAdsCampaign();
  if (prev) await archiveCampaign(prev, chileDate.format(new Date()));
  await createAdminClient().storage.from("config").remove([FILE]);
}

export type PastCampaign = { startDate: string; endDate: string; dailyBudgetClp: number; actualSpend?: SpendReading; spendLog?: SpendReading[] };

export async function getPastCampaigns() {
  return readConfigJson<PastCampaign[]>(HISTORY, []);
}

async function archiveCampaign(c: AdsCampaign, endDate: string) {
  const past = await getPastCampaigns();
  past.push({
    startDate: c.startDate,
    endDate: endDate < c.startDate ? c.startDate : endDate,
    dailyBudgetClp: c.dailyBudgetClp,
    ...(c.actualSpend && { actualSpend: c.actualSpend }),
    ...(c.spendLog && { spendLog: c.spendLog }),
  });
  await writeConfigJson(HISTORY, past);
}

/**
 * Gasto de Meta día a día (AAAA-MM-DD → CLP) de la campaña activa y las terminadas.
 * Entre dos registros del gasto real acumulado, la diferencia se reparte en partes iguales en esos días
 * (el primer tramo parte el día de inicio); después del último registro, el presupuesto diario.
 * Así el gasto cae en el mes en que se consumió, no en el que se recargó el saldo, y un registro nuevo
 * solo cambia los días desde el registro anterior.
 */
export async function metaDailySpend(now = new Date()) {
  const [active, past] = await Promise.all([getAdsCampaign(), getPastCampaigns()]);
  const today = chileDate.format(now);
  const all: PastCampaign[] = [...past, ...(active ? [{ ...active, endDate: today }] : [])];
  const out = new Map<string, number>();
  const nextDay = (ymd: string) => chileDate.format(new Date(dayStart(ymd).getTime() + 36 * 3600_000));
  const add = (d: string, v: number) => out.set(d, (out.get(d) ?? 0) + v);
  for (const c of all) {
    const end = c.endDate < today ? c.endDate : today;
    let from = c.startDate;
    let prevClp = 0;
    for (const r of spendReadings(c)) {
      const day = chileDate.format(new Date(r.asOf));
      if (day < from) {
        // Registro del mismo día que el anterior o antes del inicio: suma su diferencia al tramo ya repartido
        prevClp = Math.max(prevClp, r.clp);
        continue;
      }
      const days: string[] = [];
      for (let d = from; d <= day; d = nextDay(d)) days.push(d);
      for (const d of days) add(d, (r.clp - prevClp) / days.length);
      prevClp = r.clp;
      from = nextDay(day);
    }
    for (let d = from; d <= end; d = nextDay(d)) add(d, c.dailyBudgetClp);
  }
  return out;
}

const chileDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit" });
const chileHour = (d: Date) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Santiago", hour: "numeric", hourCycle: "h23" }).format(d));
const chileWeekday = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Santiago", weekday: "short" }).format(d);
/** Inicio del día en Chile (aprox. con el desfase actual) */
const dayStart = (ymd: string) => new Date(`${ymd}T00:00:00-03:00`);

export type AdsStats = {
  visitors: number;
  carts: number;
  checkouts: number;
  orders: number;
  revenue: number;
  days: number;
  spend: number;
  /** Cómo se calculó el gasto (real según Meta o estimado con el presupuesto) */
  spendNote: string;
  /** Clientes nuevos del anuncio y cuántos volvieron a comprar después (con sus compras y ventas sin envío) */
  repeat: { customers: number; repeaters: number; orders: number; revenue: number };
};

/** Gasto: el real anotado más el presupuesto de los días siguientes, o el presupuesto × días */
function spendOf(c: AdsCampaign, days: number, now: Date) {
  if (!c.actualSpend) return { spend: days * c.dailyBudgetClp, spendNote: `estimado: ${clp(c.dailyBudgetClp)} × ${days} días` };
  const after = Math.max(0, (now.getTime() - new Date(c.actualSpend.asOf).getTime()) / 86400_000);
  const extra = Math.round(after * c.dailyBudgetClp);
  const asOf = new Date(c.actualSpend.asOf).toLocaleDateString("es-CL", { timeZone: "America/Santiago", day: "2-digit", month: "2-digit" });
  return {
    spend: c.actualSpend.clp + extra,
    spendNote: extra > 0 ? `${clp(c.actualSpend.clp)} real al ${asOf} + ${clp(extra)} estimado desde entonces` : `real según Meta al ${asOf}`,
  };
}

export async function adsStats(c: AdsCampaign, now = new Date()): Promise<AdsStats> {
  const db = createAdminClient();
  const from = dayStart(c.startDate).toISOString();
  const { data: events, error } = await db
    .from("events")
    .select("type, data")
    .in("type", ["vista_producto", "agrego_carrito", "inicio_checkout"])
    .eq("data->>fuente", SOURCE)
    .gte("created_at", from)
    .limit(20000);
  if (error) throw new Error(error.message);
  const uniq = (t: string) => new Set((events ?? []).filter((e) => e.type === t).map((e) => String((e.data as { aid?: string }).aid))).size;

  const { data: created } = await db.from("events").select("entity_id").eq("type", "pedido_creado").eq("data->>fuente", SOURCE).gte("created_at", from);
  const ids = (created ?? []).map((e) => e.entity_id).filter(Boolean) as string[];
  let orders = 0;
  let revenue = 0;
  const repeat = { customers: 0, repeaters: 0, orders: 0, revenue: 0 };
  if (ids.length) {
    const { data } = await db.from("orders").select("id, customer_id, created_at, total_clp, shipping_clp").in("id", ids).in("status", PAID_STATUSES);
    orders = data?.length ?? 0;
    revenue = (data ?? []).reduce((s, o) => s + o.total_clp - (o.shipping_clp ?? 0), 0);

    // Recompra: clientes cuya primera compra vino del anuncio y que después volvieron a comprar
    // online (por cualquier canal: correo de recompra, directo, otro anuncio…)
    const first = new Map<string, { id: string; at: string }>();
    for (const o of data ?? []) {
      if (!o.customer_id) continue;
      const f = first.get(o.customer_id);
      if (!f || o.created_at < f.at) first.set(o.customer_id, { id: o.id, at: o.created_at });
    }
    repeat.customers = first.size;
    if (first.size) {
      const { data: all } = await db
        .from("orders")
        .select("id, customer_id, created_at, total_clp, shipping_clp")
        .eq("channel", "online")
        .in("customer_id", [...first.keys()])
        .in("status", PAID_STATUSES);
      // Los cobros aparte armados por la tienda (completar un pedido) no cuentan como recompra
      const { data: linked } = await db.from("events").select("entity_id").eq("type", "pedido_creado").in("entity_id", (all ?? []).map((o) => o.id)).not("data->>origen_pedido", "is", null);
      const isLinked = new Set((linked ?? []).map((e) => e.entity_id));
      const who = new Set<string>();
      for (const o of all ?? []) {
        const f = first.get(o.customer_id!);
        if (!f || o.id === f.id || o.created_at <= f.at || isLinked.has(o.id)) continue;
        who.add(o.customer_id!);
        repeat.orders++;
        repeat.revenue += o.total_clp - (o.shipping_clp ?? 0);
      }
      repeat.repeaters = who.size;
    }
  }
  const days = Math.max(1, Math.ceil((now.getTime() - dayStart(c.startDate).getTime()) / 86400_000));
  return { visitors: uniq("vista_producto"), carts: uniq("agrego_carrito"), checkouts: uniq("inicio_checkout"), orders, revenue, days, repeat, ...spendOf(c, days, now) };
}

function advice(kind: string, s: AdsStats) {
  if (s.visitors === 0)
    return "No llegó ninguna visita desde el anuncio. Revisa en el Administrador de anuncios que la campaña diga «Activo» (no «En revisión», «Rechazado» ni «Pausado») y que la forma de pago esté aprobada.";
  if (kind === "dia3")
    return s.carts > 0
      ? "Va bien: hay visitas y gente agregando al carrito. No toques la campaña esta semana; cada cambio reinicia el aprendizaje de Meta."
      : "Llegan visitas pero aún nadie agrega al carrito. Es temprano: no toques la campaña hasta el día 7. Mientras, revisa que las fichas de producto se vean bien en el celular.";
  if (s.orders === 0 && s.carts > 0)
    return "Hay carritos pero ninguna compra. Cambia el evento de conversión del conjunto de anuncios de «Compra» a «Agregar al carrito»: Meta aprenderá más rápido con más señales. Revisa también el costo de envío, que suele frenar la compra.";
  if (s.orders === 0) return "Hay visitas pero nadie agrega al carrito. Puede ser el precio, las fotos o el público. Mándale los números a Claude para revisar qué ajustar.";
  // Lo que decide si el anuncio se paga es que los clientes vuelvan a comprar (la primera compra deja poco)
  const r = s.repeat;
  if (r.repeaters > 0) {
    const pct = Math.round((r.repeaters / r.customers) * 100);
    return pct >= 25
      ? `${r.repeaters} de ${r.customers} clientes del anuncio ya volvieron a comprar (${pct} %): el anuncio se está pagando con las recompras. Si el costo por cliente se mantiene, puedes subir el presupuesto un 20 % (no más, para no reiniciar el aprendizaje).`
      : `${r.repeaters} de ${r.customers} clientes del anuncio volvieron a comprar (${pct} %). Vas bien, pero mantén el presupuesto hasta que la recompra supere ~25 %.`;
  }
  if (s.days < 35)
    return "Hay compras, pero todavía nadie volvió a comprar (es pronto: el café dura 3 a 4 semanas). La primera compra deja poco; el anuncio se paga con la segunda. Mantén el presupuesto y revisa la recompra en las próximas semanas.";
  return "Pasó más de un mes y ningún cliente del anuncio volvió a comprar: el anuncio no se está pagando. Considera pausarlo o mostrar solo cafés y packs, y conversa con Claude qué ajustar.";
}

const TITLES: Record<string, string> = { dia3: "Anuncios de Meta: día 3", dia7: "Anuncios de Meta: primera semana" };

async function sendReport(kind: string, c: AdsCampaign, s: AdsStats) {
  const { contactEmail } = await getSettings();
  if (!contactEmail) return false;
  const row = (k: string, v: string) => `<tr><td style="padding:6px 0;color:#8b7c70">${k}</td><td align="right"><b>${v}</b></td></tr>`;
  const title = TITLES[kind] ?? "Anuncios de Meta: resumen semanal";
  return sendEmail({
    to: contactEmail,
    subject: `${process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production" ? "[PRUEBA] " : ""}${title} · ${s.visitors} visitas, ${s.orders} compras`,
    html: emailLayout(
      title,
      `<p>Desde el ${fmtDate(dayStart(c.startDate))} (${s.days} días), según la tienda:</p>
<table width="100%" style="border-top:1px solid #eee;border-bottom:1px solid #eee;margin:16px 0">
${row("Visitas desde el anuncio", String(s.visitors))}
${row("Agregaron al carrito", String(s.carts))}
${row("Iniciaron el pago", String(s.checkouts))}
${row("Compras", String(s.orders))}
${row("Ventas (sin envío)", clp(s.revenue))}
${row("Gasto en anuncios", `${clp(s.spend)} <span style="font-weight:normal;color:#8b7c70">(${s.spendNote})</span>`)}
${s.repeat.customers ? row("Costo por cliente nuevo", clp(Math.round(s.spend / s.repeat.customers))) : ""}
${row("Volvieron a comprar", s.repeat.customers ? `${s.repeat.repeaters} de ${s.repeat.customers} clientes${s.repeat.orders ? ` · ${s.repeat.orders} ${s.repeat.orders === 1 ? "compra" : "compras"} por ${clp(s.repeat.revenue)}` : ""}` : "—")}
</table>
<p><b>Qué hacer:</b> ${escapeHtml(advice(kind, s))}</p>
<p style="color:#8b7c70;font-size:13px">El gasto real, el alcance y los clics están en el Administrador de anuncios de Meta. Algunas visitas no aparecen aquí si la persona rechazó las cookies o llegó al sitio por otro camino.</p>
<p style="margin:24px 0"><a href="${siteUrl()}/admin/reportes" style="background:#387b4d;color:#fff;padding:12px 22px;border-radius:999px;text-decoration:none">Ver Reportes</a></p>`,
    ),
  });
}

/** Lo llama la tarea periódica: envía el correo que toque (desde las 9:00 de Chile), una sola vez */
export async function runAdsFollowup(now = new Date()) {
  const c = await getAdsCampaign();
  if (!c || chileHour(now) < 9) return null;
  const today = chileDate.format(now);
  const day = Math.round((dayStart(today).getTime() - dayStart(c.startDate).getTime()) / 86400_000);
  let kind: string | null = null;
  if (day >= 3 && !c.sent.dia3 && day < 7) kind = "dia3";
  else if (day >= 7 && !c.sent.dia7) kind = "dia7";
  else if (day > 7 && chileWeekday(now) === "Mon" && !c.sent[`semana-${today}`]) kind = `semana-${today}`;
  if (!kind) return null;
  // Si falló hace menos de una hora, se espera (la tarea corre cada 5 minutos)
  if (c.failedAt && now.getTime() - new Date(c.failedAt).getTime() < 3600_000) return null;
  // Se marca antes de enviar para que dos ejecuciones seguidas no lo manden dos veces
  c.sent[kind] = now.toISOString();
  await writeConfigJson(FILE, c);
  const stats = await adsStats(c, now);
  const ok = await sendReport(kind.startsWith("semana") ? "semana" : kind, c, stats).catch((e) => {
    console.error("[anuncios] seguimiento:", e);
    return false;
  });
  if (!ok) {
    // No se pierde: se desmarca y se reintenta en una hora; Admin → Marketing muestra el problema
    delete c.sent[kind];
    c.failedAt = now.toISOString();
    c.failedKind = kind;
  } else {
    delete c.failedAt;
    delete c.failedKind;
  }
  await writeConfigJson(FILE, c);
  return ok ? kind : null;
}
