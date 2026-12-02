"use client";

import { useState, useTransition } from "react";
import { saveFairContactAction } from "./actions";

const input = "h-12 w-full rounded-xl border border-line bg-white px-3 text-base outline-none focus:border-ink";

/**
 * Después de cobrar: «¿Te avisamos cuando llegue café nuevo?». Opcional. Con su correo y su
 * permiso, le llega el correo de recompra con descuento para su primera compra online.
 */
export function FairContact({ orderId, number, onDone }: { orderId: string; number: number; onDone: () => void }) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();

  if (saved) {
    return (
      <p className="mt-4 rounded-2xl bg-leaf/10 p-3 text-sm text-leaf" data-testid="contacto-guardado">
        ✓ Contacto guardado para la venta #{number}.{consent ? " Le llegará el aviso cuando se le esté acabando el café." : ""}
      </p>
    );
  }

  return (
    <div className="mt-4 rounded-2xl border border-accent/30 bg-accent/5 p-4" data-testid="contacto-feria">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-medium">¿Le avisamos cuando llegue café nuevo? (venta #{number})</p>
          <p className="text-sm text-ink-soft">Pregúntale: «¿Te aviso por correo cuando se te esté acabando el café? Online tienes 10 % en tu primera compra».</p>
        </div>
        <button type="button" onClick={onDone} className="shrink-0 text-sm text-ink-mute underline">
          Omitir
        </button>
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        <input type="email" inputMode="email" autoComplete="off" placeholder="Correo" value={email} onChange={(e) => setEmail(e.target.value)} className={input} aria-label="Correo" />
        <input placeholder="Nombre (opcional)" value={name} onChange={(e) => setName(e.target.value)} className={input} aria-label="Nombre" />
        <input type="tel" inputMode="tel" placeholder="Celular (opcional)" value={phone} onChange={(e) => setPhone(e.target.value)} className={input} aria-label="Celular" />
      </div>
      <label className="mt-3 flex items-start gap-2 text-sm">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 size-5 accent-accent" />
        <span>Aceptó recibir novedades y avisos por correo (márcalo solo si dijo que sí).</span>
      </label>
      {error && <p className="mt-2 text-sm text-danger-deep">{error}</p>}
      <button
        type="button"
        disabled={pending || !email.trim()}
        onClick={() =>
          start(async () => {
            const err = await saveFairContactAction(orderId, { email, name, phone, consent });
            if (err) setError(err);
            else setSaved(true);
          })
        }
        className="mt-3 h-12 w-full rounded-xl bg-accent font-medium text-white disabled:opacity-50 sm:w-auto sm:px-6"
      >
        {pending ? "Guardando…" : "Guardar contacto"}
      </button>
    </div>
  );
}
