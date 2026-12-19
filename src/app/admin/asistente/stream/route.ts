import { getStaff } from "@/lib/auth";
import { askAssistant, MONTHLY_CAP_USD, monthSpendUsd, type AssistantEvent } from "@/lib/assistant/agent";
import { getSnapshot } from "@/lib/assistant/snapshot";

/*
 * Asistente del admin:
 *   POST { conversationId, question } → respuesta en vivo, una línea JSON por evento
 *        (status, text, reset, done, error).
 *   GET  → precarga la copia de datos para que la primera pregunta no espere esa carga.
 */

export const maxDuration = 300;

async function staffOr401() {
  const staff = await getStaff();
  return staff?.role === "admin" ? staff : null;
}

export async function GET() {
  if (!(await staffOr401())) return new Response(null, { status: 401 });
  try {
    await getSnapshot();
  } catch (e) {
    console.error("[asistente] precarga", e);
  }
  return new Response(null, { status: 204 });
}

export async function POST(request: Request) {
  const staff = await staffOr401();
  if (!staff) return Response.json({ error: "Tu sesión expiró. Vuelve a ingresar." }, { status: 401 });
  const spent = await monthSpendUsd();
  if (spent >= MONTHLY_CAP_USD) {
    return Response.json(
      { error: `El Asistente llegó al tope de US$${MONTHLY_CAP_USD} de este mes (lleva US$${spent.toFixed(2)}). Vuelve a estar disponible el día 1.` },
      { status: 429 },
    );
  }

  const body = (await request.json().catch(() => null)) as { conversationId?: unknown; question?: unknown } | null;
  const question = typeof body?.question === "string" ? body.question.trim() : "";
  const conversationId = typeof body?.conversationId === "string" && body.conversationId ? body.conversationId : null;
  if (!question) return Response.json({ error: "Escribe tu pregunta." }, { status: 400 });

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: AssistantEvent) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(e)}\n`));
        } catch {
          // La persona cerró la página: la respuesta igual se guarda en la conversación
        }
      };
      try {
        await askAssistant(conversationId, question, { email: staff.email, name: staff.name }, send);
      } catch (e) {
        console.error("[asistente]", e);
        send({ type: "error", message: "No pude responder ahora. Intenta de nuevo en un momento." });
      } finally {
        try {
          controller.close();
        } catch {
          // ya cerrado
        }
      }
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" },
  });
}
