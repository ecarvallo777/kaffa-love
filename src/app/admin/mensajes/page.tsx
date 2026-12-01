import { connection } from "next/server";
import Link from "next/link";
import { listSuggestedMessages } from "@/lib/suggested-messages";
import { fmtDateTime } from "@/lib/format";
import { orderLabel } from "@/lib/orders";
import { Card, Empty, PageHeader, Pill } from "@/components/admin/ui";
import { MessageCard } from "./message-card";

export const metadata = { title: "Mensajes" };

export default async function MessagesPage() {
  await connection();
  const all = await listSuggestedMessages();
  const pending = all.filter((m) => m.status === "pendiente");
  const done = all.filter((m) => m.status !== "pendiente").slice(0, 30);

  return (
    <>
      <PageHeader
        title="Mensajes"
        description="Mensajes sugeridos para escribirles a clientes por WhatsApp. Revísalos, edítalos si quieres y envíalos desde tu WhatsApp con un toque: nada se envía solo."
      />

      <h2 className="mb-3 font-display text-2xl">Por enviar {pending.length > 0 && <Pill tone="wait">{pending.length}</Pill>}</h2>
      {pending.length ? (
        <div className="space-y-4">
          {pending.map((m) => (
            <Card key={m.id}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-medium">
                  <Link href={`/admin/clientes/${m.customerId}`} className="hover:underline">
                    {m.customerName ?? "Cliente"}
                  </Link>
                  {m.orderNumber && (
                    <>
                      {" · "}
                      <Link href={`/admin/pedidos/${m.orderId}`} className="text-ink-soft hover:underline">
                        pedido {orderLabel(m.orderNumber)}
                      </Link>
                    </>
                  )}
                </p>
                <span className="text-xs text-ink-mute">{fmtDateTime(m.createdAt)}</span>
              </div>
              <p className="mt-1 text-sm text-ink-soft">
                <b>Por qué:</b> {m.reason}
              </p>
              <MessageCard id={m.id} initialText={m.text} wa={m.wa} />
            </Card>
          ))}
        </div>
      ) : (
        <Empty>No hay mensajes por enviar.</Empty>
      )}

      {done.length > 0 && (
        <>
          <h2 className="mt-10 mb-3 font-display text-2xl">Historial</h2>
          <ul className="space-y-2 text-sm">
            {done.map((m) => (
              <li key={m.id} className="rounded-xl border border-line bg-white p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{m.customerName ?? "Cliente"}</span>
                  <Pill tone={m.status === "enviado" ? "ok" : "neutral"}>{m.status === "enviado" ? "Enviado" : "Descartado"}</Pill>
                </div>
                <p className="mt-1 text-ink-soft">{m.reason}</p>
                <p className="mt-1 text-xs text-ink-mute">
                  {m.doneAt && fmtDateTime(m.doneAt)} · {m.doneBy}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
