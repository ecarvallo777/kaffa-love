import { connection } from "next/server";
import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { getConversations, MONTHLY_CAP_USD, monthSpendUsd, type AssistantMessage, type Conversation } from "@/lib/assistant/agent";
import { fmtDateTime } from "@/lib/format";
import { Markdown } from "@/components/markdown";
import { ActionForm } from "@/components/admin/action-form";
import { PageHeader } from "@/components/admin/ui";
import { Composer } from "./composer";
import { deleteConversationAction } from "./actions";

export const metadata = { title: "Asistente" };
// Cada respuesta puede tomar varias consultas
export const maxDuration = 300;

export default async function AssistantPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  await connection();
  await requireStaff(["admin"], "/admin/asistente");
  const { c } = await searchParams;
  const [all, spent] = await Promise.all([getConversations(), monthSpendUsd().catch(() => null)]);
  const current = c ? (all.find((x) => x.id === c) ?? null) : null;
  const capped = spent !== null && spent >= MONTHLY_CAP_USD;

  return (
    <>
      <PageHeader
        title="Asistente"
        description="Pregunta en palabras sobre ventas, productos, clientes, canales, ferias o gastos. Claude consulta los datos de la tienda (solo lectura, sin correos ni teléfonos) y te responde. También puede anotar tareas si se lo pides."
      />
      {spent !== null && (
        <p className={`-mt-4 mb-6 text-xs ${capped ? "rounded-xl bg-danger/10 px-3 py-2 text-danger-deep" : "text-ink-mute"}`}>
          {capped
            ? `Llegó al tope de US$${MONTHLY_CAP_USD} de este mes (lleva US$${spent.toFixed(2)}). Vuelve a estar disponible el día 1.`
            : `Gasto de este mes: US$${spent.toFixed(2)} de US$${MONTHLY_CAP_USD}.`}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[16rem_1fr] lg:items-start">
        <aside className="order-2 lg:order-1">
          {/* Celular: plegable bajo la conversación. Computador: siempre a la izquierda. */}
          <details className="group rounded-2xl border border-line bg-white/60 lg:hidden">
            <summary className="cursor-pointer list-none px-4 py-3 text-sm font-medium">
              Conversaciones anteriores ({all.length}) <span className="text-ink-mute group-open:hidden">▾</span>
            </summary>
            <ConversationList all={all} currentId={current?.id ?? null} />
          </details>
          <div className="hidden lg:block">
            <p className="mb-2 px-3 text-[11px] font-medium tracking-[0.12em] text-ink-mute uppercase">Conversaciones</p>
            <ConversationList all={all} currentId={current?.id ?? null} />
          </div>
        </aside>

        <section className="order-1 min-w-0 lg:order-2">
          {current ? (
            <>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <Link href="/admin/asistente" className="text-sm text-ink-soft hover:text-ink">
                  + Nueva conversación
                </Link>
                <ActionForm action={deleteConversationAction} confirm="¿Eliminar esta conversación?">
                  <input type="hidden" name="id" value={current.id} />
                  <button className="text-sm text-ink-mute hover:text-danger-deep">Eliminar conversación</button>
                </ActionForm>
              </div>
              <ol className="mb-6 space-y-4">
                {current.messages.map((m, i) => (
                  <MessageView key={i} m={m} />
                ))}
              </ol>
            </>
          ) : (
            <p className="mb-4 text-sm text-ink-soft">Algunas ideas para partir:</p>
          )}
          <Composer conversationId={current?.id ?? null} showSuggestions={!current} />
        </section>
      </div>
    </>
  );
}

function ConversationList({ all, currentId }: { all: Conversation[]; currentId: string | null }) {
  if (!all.length) return <p className="px-4 pb-4 text-sm text-ink-mute lg:px-0">Aún no hay conversaciones.</p>;
  return (
    <ul className="space-y-1 px-2 pb-2 lg:px-0">
      {all.map((c) => (
        <li key={c.id}>
          <Link
            href={`/admin/asistente?c=${c.id}`}
            className={`block rounded-xl px-3 py-2 text-sm ${c.id === currentId ? "bg-ink text-paper" : "hover:bg-paper-3"}`}
          >
            <span className="line-clamp-2">{c.title}</span>
            <span className={`mt-0.5 block text-xs ${c.id === currentId ? "text-paper/70" : "text-ink-mute"}`}>
              {c.by} · {fmtDateTime(c.updatedAt)}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function MessageView({ m }: { m: AssistantMessage }) {
  if (m.role === "user") {
    return (
      <li className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-ink px-4 py-3 text-[15px] whitespace-pre-line text-paper">
        <span className="mb-1 block text-xs text-paper/60">
          {m.by} · {fmtDateTime(m.at)}
        </span>
        {m.text}
      </li>
    );
  }
  const used = (m.queries?.length ?? 0) + (m.reports?.length ?? 0);
  return (
    <li className={`rounded-2xl border bg-white px-4 py-4 sm:px-5 ${m.failed ? "border-danger/40" : "border-line"}`}>
      <Markdown text={m.text} compact />
      {(used > 0 || m.tasks?.length || m.costUsd != null) && (
        <details className="mt-4 border-t border-line pt-3 text-xs text-ink-mute">
          <summary className="cursor-pointer hover:text-ink">
            Cómo lo calculé{used ? ` · ${used} consulta${used === 1 ? "" : "s"}` : ""}
            {m.seconds != null ? ` · ${m.seconds} s` : ""}
            {m.costUsd != null ? ` · US$${m.costUsd.toFixed(2)}` : ""}
          </summary>
          <ul className="mt-2 space-y-2">
            {m.reports?.map((r) => (
              <li key={r}>Reporte del admin ({r})</li>
            ))}
            {m.tasks?.map((t) => (
              <li key={t}>
                Tarea creada: <Link href="/admin/tareas" className="underline">{t}</Link>
              </li>
            ))}
            {m.queries?.map((q, i) => (
              <li key={i}>
                <p className="text-ink-soft">
                  {q.purpose} {q.error ? <span className="text-danger-deep">· error: {q.error}</span> : `· ${q.rows} fila${q.rows === 1 ? "" : "s"}`}
                </p>
                <pre className="mt-1 overflow-x-auto rounded-lg bg-paper-2 p-2 font-mono text-[11px] leading-snug whitespace-pre-wrap text-ink-soft">{q.sql}</pre>
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}
