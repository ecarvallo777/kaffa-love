"use client";

import { useState, useTransition } from "react";
import { submitReviewsAction } from "./actions";

type Item = { productId: string; name: string; rating: number | null; comment: string | null; status: string | null };

const LABELS = ["", "No me gustó", "Regular", "Bueno", "Muy bueno", "¡Excelente!"];

export function ReviewForm({
  orderId,
  token,
  defaultName,
  products,
  googleUrl,
}: {
  orderId: string;
  token: string;
  defaultName: string;
  products: Item[];
  googleUrl: string | null;
}) {
  const [values, setValues] = useState(() => Object.fromEntries(products.map((p) => [p.productId, { rating: p.rating ?? 0, comment: p.comment ?? "" }])));
  const [name, setName] = useState(defaultName);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, start] = useTransition();
  const already = products.some((p) => p.status);

  const set = (id: string, patch: Partial<{ rating: number; comment: string }>) => setValues((v) => ({ ...v, [id]: { ...v[id], ...patch } }));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const entries = Object.entries(values)
      .filter(([, v]) => v.rating > 0)
      .map(([productId, v]) => ({ productId, rating: v.rating, comment: v.comment }));
    if (!entries.length) {
      setError("Elige las estrellas de al menos un producto.");
      return;
    }
    start(async () => {
      const res = await submitReviewsAction(orderId, token, name, entries);
      if (res.ok) setDone(true);
      else setError(res.error);
    });
  }

  if (done) {
    return (
      <div className="mt-8 rounded-3xl bg-paper-2 px-6 py-10 text-center" data-testid="resena-gracias">
        <p className="font-display text-3xl">¡Gracias por tu opinión!</p>
        <p className="mx-auto mt-2 max-w-md text-ink-soft">La revisamos y la publicamos en la tienda en los próximos días.</p>
        {googleUrl && (
          <>
            <p className="mx-auto mt-6 max-w-md text-sm text-ink-soft">¿Nos ayudas un poco más? Copiar tu opinión en Google hace que más gente nos encuentre.</p>
            <a
              href={googleUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 inline-flex h-11 items-center rounded-full bg-ink px-6 text-sm font-medium text-paper hover:bg-accent"
            >
              Dejarla también en Google
            </a>
          </>
        )}
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="mt-8 space-y-5" data-testid="resena-form">
      {already && <p className="rounded-2xl bg-crema/10 p-4 text-sm text-ink-soft">Ya nos dejaste tu opinión. Si la cambias, la volvemos a revisar antes de publicarla.</p>}
      {products.map((p) => {
        const v = values[p.productId];
        return (
          <fieldset key={p.productId} className="rounded-3xl border border-line p-5">
            <legend className="px-1 font-display text-xl">{p.name}</legend>
            <div className="mt-1 flex items-center gap-1" role="radiogroup" aria-label={`Estrellas para ${p.name}`}>
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={v.rating === n}
                  aria-label={`${n} ${n === 1 ? "estrella" : "estrellas"}`}
                  onClick={() => set(p.productId, { rating: n })}
                  className={`grid size-11 place-items-center rounded-full text-3xl leading-none transition-colors ${n <= v.rating ? "text-crema" : "text-line hover:text-crema/60"}`}
                >
                  ★
                </button>
              ))}
              <span className="ml-2 text-sm text-ink-soft">{LABELS[v.rating]}</span>
            </div>
            {v.rating > 0 && (
              <label className="mt-3 block">
                <span className="mb-1.5 block text-sm font-medium">¿Qué te pareció? (opcional)</span>
                <textarea
                  value={v.comment}
                  onChange={(e) => set(p.productId, { comment: e.target.value })}
                  maxLength={1000}
                  rows={3}
                  placeholder="Por ejemplo: cómo lo preparaste, qué sabores notaste…"
                  className="w-full rounded-xl border border-line bg-paper px-4 py-3 text-base outline-none placeholder:text-ink-mute/70 focus:border-ink"
                />
              </label>
            )}
          </fieldset>
        );
      })}

      <label className="block">
        <span className="mb-1.5 block text-sm font-medium">Tu nombre, como aparecerá en la tienda</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} className="h-12 w-full rounded-xl border border-line bg-paper px-4 text-base outline-none focus:border-ink" />
        <span className="mt-1 block text-xs text-ink-mute">Sugerimos tu nombre y la inicial del apellido. Publicamos tu opinión con la marca «Compra verificada».</span>
      </label>

      {error && (
        <p role="alert" className="rounded-2xl border border-danger/30 bg-danger/5 p-3 text-sm text-danger-deep">
          {error}
        </p>
      )}
      <button
        disabled={pending}
        className="flex h-13 w-full items-center justify-center rounded-full bg-accent font-medium text-white transition-colors hover:bg-accent-deep disabled:opacity-60"
      >
        {pending ? "Enviando…" : "Enviar mi opinión"}
      </button>
    </form>
  );
}
