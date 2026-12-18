import { connection } from "next/server";
import Link from "next/link";
import { createAdminClient } from "@/lib/supabase/admin";
import { clp } from "@/lib/catalog-utils";
import { ORDER_STATUS, fmtDateTime } from "@/lib/format";
import { orderLabel } from "@/lib/orders";
import { getOrderProfits, type OrderProfit, type ProfitOrder } from "@/lib/order-profit";
import { getShipmentsToCreate } from "@/lib/bluex/carga-masiva";
import { bxTrackingUrl } from "@/lib/shipping";
import { Card, Empty, PageHeader, StatusPill, Table, btn } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/action-form";
import { dispatchWithTracking, uploadBxLabels } from "./actions";

export const metadata = { title: "Pedidos" };

const FILTERS = [
  ["", "Todos"],
  ["por_preparar", "Por preparar"],
  ["pendiente_pago", "Pendientes de pago"],
  ["enviados", "En camino / listos"],
  ["cerrados", "Entregados"],
  ["fallidos", "Expirados o cancelados"],
] as const;

const STATUS_GROUPS: Record<string, string[]> = {
  por_preparar: ["pagado", "en_preparacion"],
  pendiente_pago: ["pendiente_pago"],
  enviados: ["despachado", "listo_retiro"],
  cerrados: ["entregado"],
  fallidos: ["expirado", "rechazado", "cancelado"],
};

export default async function OrdersPage({ searchParams }: PageProps<"/admin/pedidos">) {
  await connection();
  const sp = await searchParams;
  const filter = typeof sp.estado === "string" ? sp.estado : "";
  const channel = sp.canal === "online" || sp.canal === "feria" ? sp.canal : "";
  const q = typeof sp.q === "string" ? sp.q.trim() : "";

  let query = createAdminClient()
    .from("orders")
    .select("id, number, channel, status, delivery, tracking_number, total_clp, shipping_clp, shipping_address, mp_payment_id, created_at, customers (name, email), order_items (product_id, unit_price_clp, quantity)")
    .order("created_at", { ascending: false })
    .limit(200);
  if (STATUS_GROUPS[filter]) query = query.in("status", STATUS_GROUPS[filter]);
  if (channel) query = query.eq("channel", channel);
  if (/^\d+$/.test(q)) query = query.eq("number", Number(q));
  const { data: orders, error } = await query;
  if (error) throw new Error(error.message);

  const filtered = q && !/^\d+$/.test(q)
    ? orders.filter((o) => {
        const c = o.customers as unknown as { name: string; email: string } | null;
        return `${c?.name} ${c?.email}`.toLowerCase().includes(q.toLowerCase());
      })
    : orders;

  const [profits, toShip, { data: readyRows }] = await Promise.all([
    getOrderProfits(filtered as unknown as ProfitOrder[]),
    getShipmentsToCreate(),
    // Con etiqueta de Blue Express (número de seguimiento) pero aún sin marcar despachados
    createAdminClient()
      .from("orders")
      .select("id, number, tracking_number")
      .eq("channel", "online")
      .eq("delivery", "despacho")
      .in("status", ["pagado", "en_preparacion"])
      .not("tracking_number", "is", null)
      .order("created_at"),
  ]);
  const ready = readyRows ?? [];

  const href = (params: Record<string, string>) => {
    const next = new URLSearchParams({ ...(filter && { estado: filter }), ...(channel && { canal: channel }), ...(q && { q }), ...params });
    for (const [k, v] of [...next.entries()]) if (!v) next.delete(k);
    return `/admin/pedidos${next.size ? `?${next}` : ""}`;
  };

  return (
    <>
      <PageHeader title="Pedidos" description="Pedidos online y ventas de feria." />
      {(toShip.length > 0 || ready.length > 0) && (
        <Card
          title={toShip.length ? `Blue Express: ${toShip.length} ${toShip.length === 1 ? "despacho" : "despachos"} por crear` : "Blue Express"}
          className="mb-6"
          actions={
            toShip.length > 0 ? (
              <a href="/admin/pedidos/blue-express" className={btn.primary} download>
                Descargar carga masiva (.xlsx)
              </a>
            ) : undefined
          }
        >
          <ul className="divide-y divide-line text-sm">
            {toShip.map((s) => (
              <li key={s.orderId} className="py-2">
                <Link href={`/admin/pedidos/${s.orderId}`} className="font-medium underline-offset-4 hover:underline">
                  {s.label}
                </Link>{" "}
                · {s.recipient || "—"} · {s.commune} · talla {s.size}
                {s.warnings.map((w) => (
                  <span key={w} className="mt-0.5 block text-xs text-[#8a5a1c]">
                    ⚠ {w}
                  </span>
                ))}
              </li>
            ))}
          </ul>
          {toShip.length > 0 && (
            <p className="mt-3 text-xs text-ink-mute">
              1. Pedidos pagados con despacho y sin número de seguimiento, en la plantilla oficial de Blue Express (hasta 50 por archivo). Súbelo en la plataforma Pyme → Carga
              masiva, paga y descarga el PDF de etiquetas.
            </p>
          )}

          <ActionForm action={uploadBxLabels} className="mt-4 flex flex-wrap items-end gap-3 border-t border-line pt-4">
            <label className="text-sm">
              <span className="mb-1 block font-medium">2. Sube el PDF de etiquetas</span>
              <input type="file" name="pdf" accept="application/pdf" required className="block text-sm" />
            </label>
            <button className={btn.secondary}>Leer etiquetas</button>
            <span className="w-full text-xs text-ink-mute">Guarda el número de seguimiento de cada etiqueta en su pedido (por el «Pedido #000xx»). Todavía no avisa a los clientes.</span>
          </ActionForm>

          {ready.length > 0 && (
            <ActionForm
              action={dispatchWithTracking}
              confirm={`¿Marcar ${ready.length} ${ready.length === 1 ? "pedido" : "pedidos"} como despachados? A cada cliente le llega el correo con su seguimiento.`}
              className="mt-4 border-t border-line pt-4"
            >
              <input type="hidden" name="ids" value={ready.map((o) => o.id).join(",")} />
              <p className="text-sm">
                <span className="font-medium">3. Con etiqueta, por entregar a Blue Express:</span> {ready.map((o) => `${orderLabel(o.number)} (${o.tracking_number})`).join(" · ")}
              </p>
              <button className={`${btn.primary} mt-3`}>Marcar despachados y avisar a los clientes</button>
            </ActionForm>
          )}
        </Card>
      )}
      <div className="mb-5 flex flex-wrap items-center gap-2">
        {FILTERS.map(([k, label]) => (
          <Link key={k} href={href({ estado: k })} className={`rounded-full border px-3 py-1.5 text-sm ${filter === k ? "border-ink bg-ink text-paper" : "border-line hover:border-ink"}`}>
            {label}
          </Link>
        ))}
        <span className="mx-2 h-5 w-px bg-line" />
        {[["", "Todo canal"], ["online", "Online"], ["feria", "Feria"]].map(([k, label]) => (
          <Link key={k} href={href({ canal: k })} className={`rounded-full border px-3 py-1.5 text-sm ${channel === k ? "border-ink bg-ink text-paper" : "border-line hover:border-ink"}`}>
            {label}
          </Link>
        ))}
        <form className="ml-auto" action="/admin/pedidos">
          {filter && <input type="hidden" name="estado" value={filter} />}
          {channel && <input type="hidden" name="canal" value={channel} />}
          <input name="q" defaultValue={q} placeholder="N° o cliente" className="h-9 w-44 rounded-full border border-line bg-white px-3 text-sm" />
        </form>
      </div>

      {filtered.length ? (
        <Table>
          <thead>
            <tr>
              <th>Pedido</th>
              <th>Fecha</th>
              <th>Cliente</th>
              <th>Entrega</th>
              <th>Seguimiento</th>
              <th>Estado</th>
              <th className="text-right">Total</th>
              <th className="text-right">Utilidad</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((o) => {
              const c = o.customers as unknown as { name: string; email: string } | null;
              return (
                <tr key={o.id}>
                  <td>
                    <Link href={`/admin/pedidos/${o.id}`} className="font-medium underline-offset-4 hover:underline">
                      {orderLabel(o.number)}
                    </Link>
                  </td>
                  <td className="text-ink-soft">{fmtDateTime(o.created_at)}</td>
                  <td>{o.channel === "feria" ? <span className="text-ink-mute">Venta en feria</span> : c?.name ?? "—"}</td>
                  <td className="text-ink-soft">{o.delivery === "despacho" ? "Despacho" : o.delivery === "retiro" ? "Retiro" : "Presencial"}</td>
                  <td className="tabular-nums">
                    {o.tracking_number ? (
                      <a href={bxTrackingUrl(o.tracking_number)} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-4" title="Ver en Blue Express">
                        {o.tracking_number}
                      </a>
                    ) : o.delivery === "despacho" && ["pagado", "en_preparacion"].includes(o.status) ? (
                      <span className="text-xs text-[#8a5a1c]">Por crear</span>
                    ) : (
                      <span className="text-ink-mute">—</span>
                    )}
                  </td>
                  <td><StatusPill status={o.status} /></td>
                  <td className="text-right tabular-nums">{clp(o.total_clp)}</td>
                  <td className="text-right tabular-nums">
                    <ProfitCell p={profits.get(o.id)} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      ) : (
        <Empty>No hay pedidos {filter ? `en "${FILTERS.find((f) => f[0] === filter)?.[1]}"` : ""}.</Empty>
      )}
      <p className="mt-3 text-xs text-ink-mute">
        Utilidad: productos sin IVA − costo neto − comisión de Mercado Pago − despacho gratis que pagó la tienda (tarifa de Blue Express). No incluye embalaje, publicidad
        ni los gastos de la jornada de feria. Solo pedidos pagados.
      </p>
      <p className="mt-1 text-xs text-ink-mute">Se muestran los últimos 200. Estados: {Object.values(ORDER_STATUS).map((s) => s.label).join(", ")}.</p>
    </>
  );
}

function ProfitCell({ p }: { p: OrderProfit | undefined }) {
  if (!p) return <span className="text-ink-mute">—</span>;
  const detail = [
    `Venta neta ${clp(p.net)}`,
    `Costo ${clp(p.productCost)}`,
    `Comisión ${clp(p.commission)}`,
    p.shippingPaid ? `Despacho gratis ${clp(p.shippingPaid)}` : null,
    p.missingCost ? "Falta el costo de algún producto" : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <span title={detail}>
      <span className={p.profit < 0 ? "text-danger-deep" : ""}>{p.profit < 0 ? `−${clp(-p.profit)}` : clp(p.profit)}</span>
      {p.missingCost && <span className="text-crema" aria-label="Falta el costo de algún producto"> *</span>}
      <span className="block text-xs text-ink-mute">
        {p.margin !== null ? `${Math.round(p.margin * 100)} %` : ""}
        {p.shippingPaid ? ` · envío ${clp(p.shippingPaid)}` : ""}
      </span>
    </span>
  );
}
