import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { getReviewOrder, verifyReviewToken } from "@/lib/reviews";
import { getSettings } from "@/lib/settings";
import { orderLabel } from "@/lib/orders";
import { ReviewForm } from "./review-form";

export const metadata: Metadata = { title: "Tu opinión", robots: { index: false } };

export default function ReviewPage(props: PageProps<"/resena/[orden]">) {
  return (
    <div className="mx-auto max-w-2xl px-4 pt-10 pb-6 sm:px-6 sm:pt-14">
      <Suspense fallback={<div className="h-96 animate-pulse rounded-3xl bg-paper-2" />}>
        <Review params={props.params} searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}

async function Review({ params, searchParams }: Pick<PageProps<"/resena/[orden]">, "params" | "searchParams">) {
  await connection();
  const [{ orden }, sp] = await Promise.all([params, searchParams]);
  const token = typeof sp.t === "string" ? sp.t : "";
  const order = /^[0-9a-f-]{36}$/i.test(orden) && verifyReviewToken(orden, token) ? await getReviewOrder(orden) : null;

  if (!order) {
    return (
      <Message title="Este enlace no es válido">
        Abre el enlace directamente desde el correo «¿Cómo estuvo tu café?». Si el problema sigue, <Link href="/contacto" className="underline">escríbenos</Link>.
      </Message>
    );
  }
  if (!order.reviewable) {
    return <Message title="Aún no llega tu pedido">Podrás dejar tu opinión cuando lo recibas o lo retires. ¡Gracias por la paciencia!</Message>;
  }

  const { reviewUrl: googleUrl } = await getSettings();
  return (
    <>
      <p className="text-xs font-medium tracking-[0.2em] text-accent uppercase">Pedido {orderLabel(order.number)}</p>
      <h1 className="mt-3 font-display text-4xl font-light tracking-tight sm:text-5xl">¿Cómo estuvo tu café?</h1>
      <p className="mt-4 text-ink-soft">
        Somos una tostaduría pequeña y tu opinión ayuda a que más gente nos encuentre. Cuéntanos qué te pareció cada producto: toma menos de un minuto.
      </p>
      <ReviewForm orderId={order.id} token={token} defaultName={order.defaultName} products={order.products} googleUrl={googleUrl || null} />
    </>
  );
}

function Message({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-3xl bg-paper-2 px-6 py-14 text-center">
      <h1 className="font-display text-3xl">{title}</h1>
      <p className="mx-auto mt-3 max-w-md text-ink-soft">{children}</p>
    </div>
  );
}
