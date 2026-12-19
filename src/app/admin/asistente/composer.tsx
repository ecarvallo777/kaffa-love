"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { btn } from "@/components/admin/ui";
import { askAction } from "./actions";

const SUGGESTIONS = [
  "¿Cómo van las ventas de este mes comparadas con el anterior?",
  "¿Qué productos dejan más utilidad y cuáles casi nada?",
  "¿Qué clientes compraron una vez y no han vuelto?",
  "¿De dónde llegan los pedidos online (Instagram, Google, Meta…)?",
  "¿Cuánto gastamos por categoría este mes?",
  "¿Cómo le fue a cada feria?",
];

/** Caja para preguntar. Mientras Claude responde muestra la pregunta y un aviso de espera. */
export function Composer({ conversationId, showSuggestions }: { conversationId: string | null; showSuggestions: boolean }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [asked, setAsked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [seconds, setSeconds] = useState(0);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [pending]);

  function send(question: string) {
    const q = question.trim();
    if (!q || pending) return;
    setError(null);
    setSeconds(0);
    setAsked(q);
    setText("");
    start(async () => {
      const r = await askAction(conversationId, q);
      if ("error" in r) {
        setError(r.error);
        setText(q);
        setAsked(null);
        return;
      }
      setAsked(null);
      if (r.id !== conversationId) router.push(`/admin/asistente?c=${r.id}`);
      else router.refresh();
    });
  }

  return (
    <div>
      {asked && (
        <div className="mb-4 space-y-3" aria-live="polite">
          <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-ink px-4 py-3 text-[15px] text-paper">{asked}</div>
          <div className="flex items-center gap-3 rounded-2xl border border-line bg-white px-4 py-3 text-sm text-ink-soft">
            <span className="size-2 animate-pulse rounded-full bg-leaf" />
            Revisando los datos de la tienda… {seconds}s
            <span className="text-ink-mute">(suele tardar entre 20 y 40 segundos)</span>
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
          send(text);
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
              send(text);
            }
          }}
          rows={2}
          maxLength={4000}
          disabled={pending}
          placeholder={conversationId ? "Sigue preguntando…" : "Pregunta lo que quieras sobre ventas, productos, clientes o gastos"}
          className="w-full resize-none bg-transparent px-2 py-1.5 text-[15px] outline-none disabled:opacity-60"
        />
        <div className="flex items-center justify-between gap-3 px-2 pb-1">
          <span className="text-xs text-ink-mute">Enter para enviar · Mayúscula + Enter para una línea nueva</span>
          <button className={btn.primary} disabled={pending || !text.trim()}>
            {pending ? "Pensando…" : "Preguntar"}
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
