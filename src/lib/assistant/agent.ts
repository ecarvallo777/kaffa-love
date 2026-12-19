import "server-only";
import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { readConfigJson, writeConfigJson } from "@/lib/config-store";
import { logEvent } from "@/lib/events";
import { usageOf } from "@/lib/purchases";
import { getReport, PERIODS, type PeriodKey } from "@/lib/reports";
import { addTask, cleanTaskInput, todayChile } from "@/lib/tasks";
import { isoToChileLocal } from "@/lib/format";
import { runQuery, SCHEMA_DOC } from "@/lib/assistant/snapshot";

/*
 * Asistente del admin (Admin → Inicio → Asistente). El equipo pregunta en palabras y Claude
 * consulta los datos de la tienda para responder: ventas, productos, clientes, canales, gastos.
 * Herramientas:
 *   - consulta_sql: SQL de solo lectura sobre una copia sin datos de contacto (snapshot.ts)
 *   - reporte: el mismo reporte de Admin → Reportes (utilidad neta con gastos y despacho gratis)
 *   - crear_tarea: anota una tarea en Admin → Tareas, solo si la persona lo pide
 * Las conversaciones se guardan en config/asistente.json para que todo el equipo las vea.
 */

const MODEL = "claude-opus-5-5";
const FILE = "asistente.json";
const KEEP = 60;
const MAX_TURNS_IN_CONTEXT = 12;

export type AssistantQuery = { sql: string; purpose: string; rows?: number; error?: string };
export type AssistantMessage = {
  role: "user" | "assistant";
  text: string;
  at: string;
  by?: string;
  queries?: AssistantQuery[];
  reports?: string[];
  tasks?: string[];
  costUsd?: number | null;
  failed?: boolean;
};
export type Conversation = { id: string; title: string; createdAt: string; updatedAt: string; by: string; messages: AssistantMessage[] };

export const getConversations = () => readConfigJson<Conversation[]>(FILE, []);

const PERIOD_KEYS = Object.keys(PERIODS) as [PeriodKey, ...PeriodKey[]];

function systemPrompt() {
  const weekday = new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", weekday: "long" }).format(new Date());
  const now = `${weekday} ${isoToChileLocal(new Date()).replace("T", " ")}`;
  return `Eres el asistente de datos de Kaffa Love Roasters 11:11, una tostaduría de café de especialidad de Santiago de Chile que vende en su tienda online (kaffalove.cl), en ferias y a cafeterías (precio neto por kilo). Respondes preguntas del equipo (los dueños) sobre el negocio usando sus datos reales.

Hoy es ${now} (hora de Chile).

## Herramientas
- consulta_sql: SQL de SQLite sobre una copia de solo lectura de los datos (se renueva cada 2 minutos). Es tu fuente principal.
- reporte: el mismo reporte de Admin → Reportes. Úsalo para utilidad, margen, utilidad neta (descuenta gastos del negocio, publicidad y despacho gratis), embudo y canales, para que tus cifras coincidan con las del admin.
- crear_tarea: solo cuando la persona pide explícitamente anotar o recordar algo.

## Tablas (SQLite)
${SCHEMA_DOC}

## Reglas de los datos
- Una venta es un pedido con is_paid = 1 y staff_purchase = 0. Para ventas por fecha usa paid_at_cl (o created_at_cl en feria, que se paga al instante).
- Los montos de pedidos (total_clp, subtotal_clp, unit_price_clp) incluyen IVA. cost_clp es neto. Para el margen de un producto: precio sin IVA = precio / 1.19, menos costo. Para la utilidad oficial usa la herramienta reporte.
- Fechas *_cl: texto "AAAA-MM-DD HH:MM" en hora de Chile; usa substr() o date()/strftime() de SQLite.
- Los pedidos de feria tienen channel = 'feria' y fair_session_id. Las cafeterías son orders.source = 'cafeteria' y la tabla b2b_requests.
- No hay correos, teléfonos ni direcciones exactas. Si los piden, explica que están en Admin → Clientes.
- Los datos parten en noviembre de 2026 (lanzamiento de la tienda el 16 de noviembre); hay pocos pedidos, así que evita conclusiones fuertes con muestras chicas y dilo.

## Cómo responder
- En español de Chile, directo y breve: primero la respuesta, después el detalle.
- Montos como $12.345 (punto de miles, sin decimales). Porcentajes con una decimal.
- Usa tablas markdown (| a | b |) cuando compares varias filas; listas cortas para el resto. No uses bloques de código.
- Di siempre el período y el criterio que usaste (por ejemplo "ventas pagadas, sin compras del equipo").
- Puedes enlazar al admin: [#00123](/admin/pedidos/<id>), [cliente](/admin/clientes/<id>), [producto](/admin/productos/<id>).
- Nunca inventes cifras: todo número sale de una consulta o del reporte. Si algo no está en los datos, dilo y sugiere cómo obtenerlo.
- Si la pregunta es ambigua, elige la interpretación más útil, dila en una línea y responde.
- Cuando corresponda, termina con una recomendación concreta y breve.`;
}

/** Pregunta al Asistente dentro de una conversación (nueva si no hay id) */
export async function askAssistant(conversationId: string | null, question: string, staff: { email: string; name: string }) {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("Falta ANTHROPIC_API_KEY.");
  const q = question.trim().slice(0, 4000);
  if (!q) throw new Error("Escribe tu pregunta.");

  const list = await getConversations();
  const prev = conversationId ? list.find((c) => c.id === conversationId) : undefined;
  const history = (prev?.messages ?? []).filter((m) => !m.failed).slice(-MAX_TURNS_IN_CONTEXT);

  const queries: AssistantQuery[] = [];
  const reports: string[] = [];
  const tasks: string[] = [];

  const sqlTool = betaZodTool({
    name: "consulta_sql",
    description: "Ejecuta UNA consulta SELECT de SQLite sobre la copia de solo lectura de los datos de la tienda. Devuelve hasta 300 filas en JSON.",
    inputSchema: z.object({
      sql: z.string().describe("Consulta SELECT (o WITH … SELECT) de SQLite, sin punto y coma"),
      proposito: z.string().describe("Para qué sirve esta consulta, en pocas palabras y en español"),
    }),
    run: async ({ sql, proposito }) => {
      const r = await runQuery(sql);
      queries.push({ sql, purpose: proposito, ...("error" in r ? { error: r.error } : { rows: r.rows.length }) });
      if ("error" in r) return `Error de SQL: ${r.error}`;
      return JSON.stringify({ filas: r.rows, ...(r.truncated ? { aviso: "Hay más de 300 filas: agrega filtros o agrupa." } : {}) });
    },
  });

  const reportTool = betaZodTool({
    name: "reporte",
    description:
      "Reporte de Admin → Reportes para un período: ventas, utilidad y margen (current) con el período anterior (previous), utilidad neta con gastos del negocio y despacho gratis (net), ticket promedio, productos, embudo, canales de llegada, clientes nuevos y recurrentes, comunas y ferias.",
    inputSchema: z.object({
      periodo: z.enum(PERIOD_KEYS).describe("mes = mes en curso; mes_ant = mes anterior completo; 7d, 30d, 90d, 12m = últimos días"),
      canal: z.enum(["todos", "online", "feria"]).default("todos"),
    }),
    run: async ({ periodo, canal }) => {
      reports.push(`${periodo} · ${canal}`);
      const r = await getReport(periodo, canal);
      // Lo que más sirve para responder; las series largas por hora/día de feria se omiten
      return JSON.stringify({ ...r, fairHours: undefined, weekdays: undefined });
    },
  });

  const taskTool = betaZodTool({
    name: "crear_tarea",
    description: "Agrega una tarea a Admin → Tareas. Úsala solo si la persona pide explícitamente anotar, recordar o agendar algo.",
    inputSchema: z.object({
      titulo: z.string().max(160),
      detalle: z.string().max(2000).optional(),
      fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Fecha límite AAAA-MM-DD, si la dieron"),
      prioridad_alta: z.boolean().optional(),
    }),
    run: async ({ titulo, detalle, fecha, prioridad_alta }) => {
      const input = cleanTaskInput({ title: titulo, notes: detalle, due: fecha, priority: prioridad_alta ? "alta" : "normal", assignee: null, link: null });
      if ("error" in input) return `No se pudo crear: ${input.error}`;
      if (input.due && input.due < todayChile()) return "No se pudo crear: la fecha ya pasó.";
      await addTask(input, staff.email);
      tasks.push(input.title);
      return "Tarea creada en Admin → Tareas (sin responsable).";
    },
  });

  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...history.map((m) => ({ role: m.role, content: m.role === "user" ? `${m.by ? `(${m.by}) ` : ""}${m.text}` : m.text })),
    { role: "user", content: `(${staff.name}) ${q}` },
  ];

  const client = new Anthropic();
  const runner = client.beta.messages.toolRunner({
    model: MODEL,
    max_tokens: 16000,
    thinking: { type: "adaptive" },
    output_config: { effort: "medium" },
    system: systemPrompt(),
    tools: [sqlTool, reportTool, taskTool],
    messages,
    max_iterations: 15,
  });

  let last: Anthropic.Beta.BetaMessage | null = null;
  let cost: number | null = 0;
  let broken = false;
  try {
    for await (const message of runner) {
      last = message;
      const c = usageOf(message).costUsd;
      cost = cost === null || c === null ? null : cost + c;
    }
  } catch (e) {
    // Si ya anotó una tarea, se guarda la conversación para que al reintentar no se duplique
    if (!tasks.length) throw e;
    console.error("[asistente] se cortó después de crear tareas", e);
    broken = true;
  }
  const costUsd = cost === null ? null : Math.round(cost * 10000) / 10000;

  let text = broken
    ? `Se cortó la conexión antes de terminar. Alcancé a anotar en Admin → Tareas: ${tasks.map((t) => `«${t}»`).join(", ")}. No hace falta volver a pedirla.`
    : (last?.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("\n\n").trim() ?? "");
  const failed = broken || !last || last.stop_reason === "refusal" || !text;
  if (last?.stop_reason === "max_tokens") text += "\n\n_(La respuesta quedó incompleta: pide un resumen más corto.)_";
  if (last?.stop_reason === "tool_use") text ||= "No alcancé a terminar el análisis. Intenta con una pregunta más acotada.";
  if (failed && !text) text = "No pude responder esta pregunta. Intenta formularla de otra manera.";

  const at = new Date().toISOString();
  const userMsg: AssistantMessage = { role: "user", text: q, at, by: staff.name };
  const answer: AssistantMessage = { role: "assistant", text, at, queries, reports, tasks, costUsd, ...(failed ? { failed: true } : {}) };

  // Se vuelve a leer por si otra persona guardó mientras tanto
  const fresh = await getConversations();
  let conv = prev ? fresh.find((c) => c.id === prev.id) : undefined;
  if (!conv) {
    conv = { id: randomUUID(), title: q.replace(/\s+/g, " ").slice(0, 80), createdAt: at, updatedAt: at, by: staff.name, messages: [] };
    fresh.unshift(conv);
  }
  conv.messages.push(userMsg, answer);
  conv.updatedAt = at;
  fresh.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  await writeConfigJson(FILE, fresh.slice(0, KEEP));

  await logEvent("asistente_pregunta", "assistant", null, {
    conversacion: conv.id,
    pregunta: q.slice(0, 300),
    consultas: queries.length,
    reportes: reports.length,
    tareas: tasks.length,
    costo_usd: costUsd,
    por: staff.email,
  });
  return conv.id;
}

export async function deleteConversation(id: string) {
  const list = await getConversations();
  await writeConfigJson(FILE, list.filter((c) => c.id !== id));
}
