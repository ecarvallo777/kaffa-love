import type { ReviewSummary } from "@/lib/reviews";

/** Estrellas de 0 a 5 (admite medias: 4,5 → cuatro llenas y una a medias) */
export function Stars({ value, className = "" }: { value: number; className?: string }) {
  return (
    <span className={`relative inline-block leading-none ${className}`} aria-hidden>
      <span className="text-line">★★★★★</span>
      <span className="absolute inset-0 overflow-hidden whitespace-nowrap text-crema" style={{ width: `${(value / 5) * 100}%` }}>
        ★★★★★
      </span>
    </span>
  );
}

const fmt = (n: number) => n.toLocaleString("es-CL", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Junto al nombre del producto: promedio y cantidad, con enlace a la lista */
export function ReviewsSummary({ summary }: { summary: ReviewSummary }) {
  if (!summary.count) return null;
  return (
    <a href="#resenas" className="mt-2 inline-flex items-center gap-2 text-sm text-ink-soft hover:text-ink" data-testid="resumen-resenas">
      <Stars value={summary.average} className="text-base" />
      <span>
        <b className="font-medium text-ink">{fmt(summary.average)}</b> · {summary.count} {summary.count === 1 ? "reseña" : "reseñas"}
      </span>
    </a>
  );
}

export function ReviewsSection({ summary }: { summary: ReviewSummary }) {
  if (!summary.count) return null;
  return (
    <section id="resenas" className="mt-16 scroll-mt-32" aria-labelledby="titulo-resenas">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h2 id="titulo-resenas" className="font-display text-3xl tracking-tight sm:text-4xl">
          Lo que dicen quienes lo compraron
        </h2>
        <p className="flex items-center gap-2 text-ink-soft">
          <Stars value={summary.average} className="text-xl" />
          <span>
            <b className="font-medium text-ink">{fmt(summary.average)}</b> de 5 · {summary.count} {summary.count === 1 ? "reseña" : "reseñas"}
          </span>
        </p>
      </div>
      <ul className="mt-6 grid gap-4 md:grid-cols-2">
        {summary.reviews.slice(0, 12).map((r) => (
          <li key={r.id} className="rounded-3xl border border-line p-5">
            <div className="flex items-center justify-between gap-3">
              <Stars value={r.rating} className="text-lg" />
              <span className="text-xs text-ink-mute">
                {new Date(r.createdAt).toLocaleDateString("es-CL", { timeZone: "America/Santiago", month: "long", year: "numeric" })}
              </span>
            </div>
            {r.comment && <p className="mt-3 leading-relaxed whitespace-pre-line">{r.comment}</p>}
            <p className="mt-3 text-sm">
              <span className="font-medium">{r.displayName}</span>
              <span className="text-leaf"> · ✓ Compra verificada</span>
            </p>
            {r.reply && (
              <div className="mt-3 rounded-2xl bg-paper-2 p-3 text-sm">
                <p className="text-xs font-medium tracking-wide text-accent uppercase">Respuesta de Kaffa Love</p>
                <p className="mt-1 text-ink-soft whitespace-pre-line">{r.reply}</p>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
