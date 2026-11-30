import { connection } from "next/server";
import Link from "next/link";
import { listReviews, type AdminReview } from "@/lib/reviews";
import { fmtDateTime } from "@/lib/format";
import { orderLabel } from "@/lib/orders";
import { ActionForm } from "@/components/admin/action-form";
import { Card, Empty, PageHeader, Pill, btn, textarea } from "@/components/admin/ui";
import { moderateReviewAction, replyReviewAction } from "./actions";

export const metadata = { title: "Reseñas" };

export default async function ReviewsAdminPage() {
  await connection();
  const { reviews, ready } = await listReviews();
  const pending = reviews.filter((r) => r.status === "pendiente");
  const rest = reviews.filter((r) => r.status !== "pendiente");

  return (
    <>
      <PageHeader
        title="Reseñas"
        description="Opiniones de quienes compraron, enviadas desde el correo «¿Cómo estuvo tu café?». Se publican en la ficha del producto solo cuando las apruebas."
      />

      {!ready ? (
        <Card title="Falta activar las reseñas">
          <p className="text-sm text-ink-soft">
            Ejecuta en el SQL Editor de Supabase el archivo <code>supabase/migrations/20261130000000_resenas.sql</code> (crea la tabla de reseñas). Mientras tanto, la
            tienda funciona igual y simplemente no muestra reseñas.
          </p>
        </Card>
      ) : (
        <>
          <Card title="Antes de rechazar una reseña">
            <p className="text-sm text-ink-soft">
              Publica también las negativas: ocultarlas va contra la ley del consumidor y la gente desconfía de los productos con puras 5 estrellas. Rechaza solo las
              ofensivas, el spam o las que traen datos personales. Mejor que rechazar, <b>responde</b>: tu respuesta aparece bajo la reseña.
            </p>
          </Card>

          <h2 className="mt-8 mb-3 font-display text-2xl">Por revisar {pending.length > 0 && <Pill tone="wait">{pending.length}</Pill>}</h2>
          {pending.length ? <List reviews={pending} /> : <Empty>No hay reseñas por revisar.</Empty>}

          {rest.length > 0 && (
            <>
              <h2 className="mt-10 mb-3 font-display text-2xl">Revisadas</h2>
              <List reviews={rest} />
            </>
          )}
        </>
      )}
    </>
  );
}

function List({ reviews }: { reviews: AdminReview[] }) {
  return (
    <ul className="space-y-3">
      {reviews.map((r) => (
        <li key={r.id} className="rounded-2xl border border-line bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-lg text-crema" aria-label={`${r.rating} de 5 estrellas`}>
              {"★".repeat(r.rating)}
              <span className="text-line">{"★".repeat(5 - r.rating)}</span>
            </p>
            <StatusTag status={r.status} />
          </div>
          <p className="mt-1 font-medium">
            {r.productSlug ? (
              <Link href={`/producto/${r.productSlug}`} className="hover:underline" target="_blank">
                {r.productName}
              </Link>
            ) : (
              r.productName
            )}
          </p>
          {r.comment ? <p className="mt-1 whitespace-pre-line text-sm">{r.comment}</p> : <p className="mt-1 text-sm text-ink-mute">Sin comentario.</p>}
          <p className="mt-2 text-xs text-ink-mute">
            {r.displayName} · {r.orderNumber ? `pedido ${orderLabel(r.orderNumber)} · ` : ""}
            {fmtDateTime(r.createdAt)}
          </p>

          <div className="mt-3 flex flex-wrap gap-2">
            {r.status !== "publicada" && (
              <ActionForm action={moderateReviewAction}>
                <input type="hidden" name="id" value={r.id} />
                <input type="hidden" name="status" value="publicada" />
                <button className={btn.primary}>Publicar</button>
              </ActionForm>
            )}
            {r.status !== "rechazada" && (
              <ActionForm action={moderateReviewAction} confirm="¿Rechazar esta reseña? No se mostrará en la tienda. Recházala solo si es ofensiva, spam o trae datos personales.">
                <input type="hidden" name="id" value={r.id} />
                <input type="hidden" name="status" value="rechazada" />
                <button className={btn.secondary}>{r.status === "publicada" ? "Quitar de la tienda" : "Rechazar"}</button>
              </ActionForm>
            )}
          </div>

          <details className="mt-3" open={!!r.reply}>
            <summary className="cursor-pointer text-sm text-ink-soft">{r.reply ? "Tu respuesta" : "Responder públicamente"}</summary>
            <ActionForm action={replyReviewAction} className="mt-2 space-y-2">
              <input type="hidden" name="id" value={r.id} />
              <textarea name="reply" defaultValue={r.reply ?? ""} rows={2} maxLength={1000} className={textarea} placeholder="¡Gracias por tu opinión! …" />
              <button className={btn.secondary}>Guardar respuesta</button>
            </ActionForm>
          </details>
        </li>
      ))}
    </ul>
  );
}

function StatusTag({ status }: { status: AdminReview["status"] }) {
  return status === "publicada" ? <Pill tone="ok">Publicada</Pill> : status === "rechazada" ? <Pill tone="neutral">Rechazada</Pill> : <Pill tone="wait">Pendiente</Pill>;
}
