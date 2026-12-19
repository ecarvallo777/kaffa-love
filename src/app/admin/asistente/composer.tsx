"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { btn } from "@/components/admin/ui";
import { Markdown } from "@/components/markdown";

const SUGGESTIONS = [
  "¿Cómo van las ventas de este mes comparadas con el anterior?",
  "¿Qué productos dejan más utilidad y cuáles casi nada?",
  "¿Qué clientes compraron una vez y no han vuelto?",
  "¿De dónde llegan los pedidos online (Instagram, Google, Meta…)?",
  "¿Cuánto gastamos por categoría este mes?",
  "¿Cómo le fue a cada feria?",
];

type Event =
  | { type: "status"; text: string }
  | { type: "text"; delta: string }
  | { type: "reset" }
  | { type: "done"; id: string }
  | { type: "error"; message: string };

const ENDPOINT = "/admin/asistente/stream";

/** Caja para preguntar. Muestra el avance y la respuesta a medida que Claude la escribe. */
export function Composer({ conversationId, showSuggestions }: { conversationId: string | null; showSuggestions: boolean }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [asked, setAsked] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [, startTransition] = useTransition();
  const box = useRef<HTMLTextAreaElement>(null);

  // Precarga la copia de datos: la primera pregunta no espera esa carga
  useEffect(() => {
    void fetch(ENDPOINT, { method: "GET", cache: "no-store" }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [busy]);

  async function send(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    setError(null);
    setSeconds(0);
    setAsked(q);
    setDraft("");
    setStatus("Pensando…");
    setText("");
    setBusy(true);

    let doneId: string | null = null;
    let failure: string | null = null;
    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId, question: q }),
      });
      if (!res.ok || !res.body) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(j?.error ?? "No pude responder ahora. Intenta de nuevo en un momento.");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const e = JSON.parse(line) as Event;
          if (e.type === "status") setStatus(e.text);
          else if (e.type === "text") setDraft((d) => d + e.delta);
          else if (e.type === "reset") setDraft("");
          else if (e.type === "done") doneId = e.id;
          else if (e.type === "error") failure = e.message;
        }
      }
      if (!doneId && !failure) failure = "Se cortó la conexión. Si la respuesta no aparece, vuelve a preguntar.";
    } catch (e) {
      failure = (e as Error).message;
    }

    setBusy(false);
    if (failure || !doneId) {
      setError(failure);
      setText(q);
      setAsked(null);
      setDraft("");
      return;
    }
    const id = doneId;
    // La respuesta guardada reemplaza al borrador en el mismo cambio de pantalla
    startTransition(() => {
      if (id !== conversationId) router.push(`/admin/asistente?c=${id}`);
      else router.refresh();
      setAsked(null);
      setDraft("");
    });
  }

  return (
    <div>
      {asked && (
        <div className="mb-4 space-y-3" aria-live="polite">
          <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-ink px-4 py-3 text-[15px] text-paper">{asked}</div>
          <div className="rounded-2xl border border-line bg-white px-4 py-4 sm:px-5">
            {draft ? <Markdown text={draft} compact /> : null}
            {busy && (
              <p className={`flex items-center gap-3 text-sm text-ink-soft ${draft ? "mt-3 border-t border-line pt-3" : ""}`}>
                <span className="size-2 shrink-0 animate-pulse rounded-full bg-leaf" />
                <span className="min-w-0 truncate">{draft ? "Escribiendo…" : status}</span>
                <span className="ml-auto shrink-0 text-xs text-ink-mute tabular-nums">{seconds}s</span>
              </p>
            )}
          </div>
        </div>
      )}

      {showSuggestions && !asked && (
        <div className="mb-4 flex flex-wrap gap-2">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setText(s);
                box.current?.focus();
              }}
              className="rounded-full border border-line bg-white px-3 py-1.5 text-left text-sm text-ink-soft hover:border-ink hover:text-ink"
            >
              {s}
            </button>
          ))}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
        className="rounded-2xl border border-line bg-white p-2 focus-within:border-ink"
      >
        <label htmlFor="pregunta" className="sr-only">
          Tu pregunta
        </label>
        <textarea
          id="pregunta"
          ref={box}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send(text);
            }
          }}
          rows={2}
          maxLength={4000}
          disabled={busy}
          placeholder={conversationId ? "Sigue preguntando…" : "Pregunta lo que quieras sobre ventas, productos, clientes o gastos"}
          className="w-full resize-none bg-transparent px-2 py-1.5 text-[15px] outline-none disabled:opacity-60"
        />
        <div className="flex items-center justify-between gap-3 px-2 pb-1">
          <span className="text-xs text-ink-mute">Enter para enviar · Mayúscula + Enter para una línea nueva</span>
          <button className={btn.primary} disabled={busy || !text.trim()}>
            {busy ? "Respondiendo…" : "Preguntar"}
          </button>
        </div>
      </form>
      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger-deep">
          {error}
        </p>
      )}
    </div>
  );
}
