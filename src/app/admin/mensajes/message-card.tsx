"use client";

import { useState, useTransition } from "react";
import { btn, textarea } from "@/components/admin/ui";
import { setMessageStatusAction } from "./actions";

/** Mensaje sugerido: se puede editar y se envía desde el WhatsApp propio con un toque */
export function MessageCard({ id, initialText, wa }: { id: string; initialText: string; wa: string | null }) {
  const [text, setText] = useState(initialText);
  const [opened, setOpened] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const act = (status: "enviado" | "descartado") =>
    start(async () => {
      const r = await setMessageStatusAction(id, status, text);
      if ("error" in r && r.error) setError(r.error);
    });

  return (
    <div className="mt-3 space-y-2">
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} maxLength={2000} className={textarea} aria-label="Mensaje" />
      <div className="flex flex-wrap items-center gap-2">
        {wa ? (
          <a
            href={`https://wa.me/${wa}?text=${encodeURIComponent(text)}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setOpened(true)}
            className={btn.primary}
            data-testid="enviar-whatsapp"
          >
            Enviar por WhatsApp
          </a>
        ) : (
          <span className="text-sm text-danger-deep">El cliente no tiene un celular válido: escríbele por otro medio.</span>
        )}
        <button type="button" disabled={pending} onClick={() => act("enviado")} className={opened ? btn.primary : btn.secondary}>
          {opened ? "Listo, lo envié" : "Marcar enviado"}
        </button>
        <button type="button" disabled={pending} onClick={() => act("descartado")} className={btn.secondary}>
          Descartar
        </button>
      </div>
      {opened && <p className="text-xs text-ink-mute">Se abrió WhatsApp con el mensaje. Después de enviarlo, márcalo como enviado.</p>}
      {error && <p className="text-sm text-danger-deep">{error}</p>}
    </div>
  );
}
