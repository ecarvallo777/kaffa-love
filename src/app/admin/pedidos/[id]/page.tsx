import { connection } from "next/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { clp } from "@/lib/catalog-utils";
import type { Grind } from "@/lib/catalog-types";
import { grindLabel } from "@/lib/grinds";
import { EVENT_LABELS, fmtDateTime } from "@/lib/format";
import { getOrder, orderLabel } from "@/lib/orders";
import { ActionForm } from "@/components/admin/action-form";
import { Card, PageHeader, Pill, StatusPill, btn, field } from "@/components/admin/ui";
import { changeOrderStatus, saveTracking, setOrderSourceAction } from "../actions";
import { getCatalog } from "@/lib/catalog";
import { getSettings } from "@/lib/settings";
import { PARCEL_LABEL, bxTrackingUrl, choosePackage, parcelItems } from "@/lib/shipping";
import { baseOrderOf, linkedOrders } from "@/lib/linked-orders";
import { LinkedOrderForm } from "../linked-order-form";
import { SOURCE_OPTIONS, sourceName } from "@/lib/source";
import { getOrderProfits, type OrderProfit, type ProfitOrder } from "@/lib/order-profit";

export default async function OrderDetail({ params }: PageProps<"/admin/pedidos/[id]">) {
  await connection();
  const { id } = await params;
  const order = await getOrder(id);
  if (!order) notFound();

  const { data: events } = await createAdminClient()
    .from("events")
    .select("id, type, data, created_at")
    .eq("entity_id", id)
    .order("created_at");

  const items = order.order_items as { id: string; product_id: string; product_name: string; unit_price_clp: number; quantity: number; grind: Grind | null }[];
  // Caja sugerida para embalar (la misma regla con que se cobró el despacho)
  const [catalog, settings] = order.delivery === "despacho" ? await Promise.all([getCatalog(), getSettings()]) : [null, null];
  const pack =
    catalog && settings
      ? choosePackage(parcelItems(items.map((i) => ({ productId: i.product_id, qty: i.quantity })), catalog.products, catalog.bundleItems), settings.boxes)
      : null;
  const customer = order.customers as { name: string; email: string; phone: string } | null;
  const pickup = order.pickup_locations as { name: string; address: string } | null;
  const address = order.shipping_address as Record<string, string | null> | null;
  const isOnline = order.channel === "online";
  const gift = events?.find((e) => e.type === "regalo")?.data as { mensaje: string | null; recibe: string | null } | undefined;
  const source = ((events?.find((e) => e.type === "pedido_creado")?.data as { fuente?: string } | undefined)?.fuente ?? "directo");

  const actions: { status: string; label: string; primary?: boolean }[] = [];
  if (isOnline) {
    if (order.status === "pagado") actions.push({ status: "en_preparacion", label: "Marcar en preparación (avisa al cliente)", primary: true });
    if (["pagado", "en_preparacion"].includes(order.status)) {
      if (order.delivery === "retiro") actions.push({ status: "listo_retiro", label: "Listo para retiro (avisa al cliente)", primary: order.status === "en_preparacion" });
    }
    if (["despachado", "listo_retiro"].includes(order.status)) actions.push({ status: "entregado", label: order.delivery === "retiro" ? "Marcar retirado (avisa al cliente)" : "Marcar entregado (avisa al cliente)", primary: true });
  }
  // Cobros aparte: pedidos vinculados que salen de este, y el pedido del que este es complemento
  const canAddProducts = isOnline && ["pagado", "en_preparacion", "listo_retiro"].includes(order.status);
  const [linked, baseOrder, { data: products }] = isOnline
    ? await Promise.all([
        linkedOrders(order.id),
        baseOrderOf(order.id),
        canAddProducts
          ? createAdminClient().from("products").select("id, name, type, price_clp, track_stock, stock").eq("active", true).in("type", ["cafe", "accesorio", "promocion"]).order("name")
          : Promise.resolve({ data: null }),
      ])
    : [[], null, { data: null }];
  const profit = (await getOrderProfits([order as unknown as ProfitOrder])).get(order.id);
  const canCancel = isOnline && ["pendiente_pago", "pagado", "en_preparacion", "listo_retiro"].includes(order.status);
  const canShip = isOnline && order.delivery === "despacho" && ["pagado", "en_preparacion"].includes(order.status);

  return (
    <>
      <Link href="/admin/pedidos" className="text-sm text-ink-soft hover:text-ink">← Pedidos</Link>
      <PageHeader
        title={`Pedido ${orderLabel(order.number)}`}
        description={`${isOnline ? "Online" : "Feria"} · ${fmtDateTime(order.created_at)}`}
        actions={<StatusPill status={order.status} />}
      />

      <div className="grid gap-6 xl:grid-cols-[1.3fr_1fr]">
        <div className="space-y-6">
          <Card title="Productos">
            <ul className="divide-y divide-line text-sm">
              {items.map((i) => (
                <li key={i.id} className="flex justify-between gap-4 py-2.5">
                  <span>
                    <span className="font-medium">{i.quantity} ×</span> {i.product_name}
                    {i.grind && <Pill tone="wait">Molienda {grindLabel(i.grind)?.toLowerCase()}</Pill>}
                  </span>
                  <span className="tabular-nums">{clp(i.unit_price_clp * i.quantity)}</span>
                </li>
              ))}
              <li className="flex justify-between py-2.5 text-ink-soft">
                <span>Envío {order.shipping_service ? `· ${order.shipping_service}` : ""}</span>
                <span className="tabular-nums">{clp(order.shipping_clp)}</span>
              </li>
              <li className="flex justify-between py-2.5 text-base font-medium">
                <span>Total</span>
                <span className="tabular-nums">{clp(order.total_clp)}</span>
              </li>
            </ul>
            {order.mp_payment_id && <p className="mt-2 text-xs text-ink-mute">Pago Mercado Pago: {order.mp_payment_id}</p>}
            {isOnline && (
              <ActionForm action={setOrderSourceAction} className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                <input type="hidden" name="orderId" value={order.id} />
                <label htmlFor="fuente" className="text-ink-soft">
                  Canal de llegada
                </label>
                <select id="fuente" name="fuente" defaultValue={source} className={`${field} h-9 w-auto`}>
                  {SOURCE_OPTIONS.map((s) => (
                    <option key={s} value={s}>
                      {sourceName(s)}
                    </option>
                  ))}
                </select>
                <button className={btn.secondary}>Guardar</button>
                <span className="w-full text-xs text-ink-mute">Corrígelo si sabes por dónde llegó (por ejemplo, vio el anuncio y compró después desde otro navegador).</span>
              </ActionForm>
            )}
            {pack && (
              <p className={`mt-3 rounded-xl p-3 text-sm ${pack.oversize ? "bg-danger/10 text-danger-deep" : "bg-paper-2"}`} data-testid="caja-sugerida">
                📦 {pack.box ? (
                  <>
                    Embálalo en la <b>{pack.box.name}</b> ({pack.box.lengthCm} × {pack.box.widthCm} × {pack.box.heightCm} cm)
                  </>
                ) : (
                  <>Va en sobre o bolsa</>
                )}{" "}
                · talla {PARCEL_LABEL[pack.size]}
                {pack.oversize && " · No cabe en ninguna caja: revisa si va en dos paquetes."}
              </p>
            )}
          </Card>

          {profit && <ProfitCard p={profit} channel={order.channel} />}

          {baseOrder && (
            <p className="rounded-xl bg-paper-2 p-3 text-sm" data-testid="complemento-de">
              Cobro aparte que complementa el{" "}
              <Link href={`/admin/pedidos/${baseOrder.id}`} className="font-medium underline">
                pedido {orderLabel(baseOrder.number)}
              </Link>
              : despáchalo o entrégalo junto con ese pedido.
            </p>
          )}

          {(linked.length > 0 || canAddProducts) && (
            <Card title="Agregar productos (cobro aparte)">
              {linked.length > 0 && (
                <ul className="mb-4 space-y-1 text-sm">
                  {linked.map((l) => (
                    <li key={l.id} className="flex flex-wrap items-center gap-2">
                      <Link href={`/admin/pedidos/${l.id}`} className="font-medium hover:underline">
                        Pedido {orderLabel(l.number)}
                      </Link>
                      <span className="tabular-nums text-ink-soft">{clp(l.total_clp)}</span>
                      <StatusPill status={l.status} />
                      {l.status === "pendiente_pago" && l.reserved_until && <span className="text-xs text-ink-mute">vence {fmtDateTime(l.reserved_until)}</span>}
                    </li>
                  ))}
                </ul>
              )}
              {canAddProducts && (
                <details>
                  <summary className="cursor-pointer text-sm text-ink-soft">
                    Cobrar productos que el cliente quiere sumar (con un enlace de pago nuevo y precio a elección)
                  </summary>
                  <div className="mt-3">
                    <LinkedOrderForm
                      orderId={order.id}
                      pickup={order.delivery === "retiro"}
                      products={(products ?? []).map((p) => ({ id: p.id, name: p.name, type: p.type, priceClp: p.price_clp, stock: p.track_stock ? p.stock : null }))}
                    />
                  </div>
                </details>
              )}
            </Card>
          )}

          {gift && (
            <Card title="🎁 Es para regalo">
              <p className="text-sm font-medium">Envuélvelo para regalo, escribe la dedicatoria en una tarjeta y no incluyas precios ni boleta en el paquete.</p>
              {gift.recibe && (
                <p className="mt-2 text-sm">
                  Va a nombre de: <b>{gift.recibe}</b>
                </p>
              )}
              {gift.mensaje ? (
                <blockquote className="mt-3 rounded-xl bg-paper-2 p-4 font-display text-lg whitespace-pre-line">{gift.mensaje}</blockquote>
              ) : (
                <p className="mt-2 text-sm text-ink-mute">Sin dedicatoria.</p>
              )}
            </Card>
          )}

          {isOnline && (actions.length > 0 || canCancel || canShip) && (
            <Card title="Siguiente paso">
              <div className="flex flex-wrap gap-2">
                {actions.map((a) => (
                  <ActionForm key={a.status} action={changeOrderStatus}>
                    <input type="hidden" name="orderId" value={order.id} />
                    <input type="hidden" name="status" value={a.status} />
                    <button className={a.primary ? btn.primary : btn.secondary}>{a.label}</button>
                  </ActionForm>
                ))}
              </div>
              {canShip && (
                <ActionForm action={changeOrderStatus} className="mt-4 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="orderId" value={order.id} />
                  <input type="hidden" name="status" value="despachado" />
                  <label className="min-w-56 flex-1">
                    <span className="mb-1 block text-sm font-medium">N° de seguimiento Blue Express</span>
                    <input name="tracking" className={field} placeholder="Opcional" />
                  </label>
                  <button className={btn.primary}>Marcar despachado (avisa al cliente)</button>
                </ActionForm>
              )}
              {canCancel && (
                <ActionForm
                  action={changeOrderStatus}
                  className="mt-6 border-t border-line pt-4"
                  confirm="¿Cancelar este pedido? El stock vuelve al inventario. Si estaba pagado, deberás devolver el dinero desde Mercado Pago."
                >
                  <input type="hidden" name="orderId" value={order.id} />
                  <input type="hidden" name="status" value="cancelado" />
                  <button className={btn.danger}>Cancelar pedido</button>
                </ActionForm>
              )}
            </Card>
          )}

          {order.status === "despachado" && (
            <Card title="Seguimiento">
              <ActionForm action={saveTracking} className="flex flex-wrap items-end gap-2">
                <input type="hidden" name="orderId" value={order.id} />
                <input name="tracking" defaultValue={order.tracking_number ?? ""} className={`${field} max-w-xs`} />
                <button className={btn.secondary}>Guardar</button>
              </ActionForm>
              {order.tracking_number && (
                <a href={bxTrackingUrl(order.tracking_number)} target="_blank" rel="noreferrer" className="mt-3 inline-block text-sm underline underline-offset-4">
                  Ver el envío en Blue Express ↗
                </a>
              )}
            </Card>
          )}
        </div>

        <div className="space-y-6">
          {isOnline && (
            <Card title="Cliente">
              <p className="font-medium">{customer?.name}</p>
              <p className="text-sm"><a href={`mailto:${customer?.email}`} className="underline-offset-4 hover:underline">{customer?.email}</a></p>
              <p className="text-sm"><a href={`tel:${customer?.phone}`} className="underline-offset-4 hover:underline">{customer?.phone}</a></p>
              <div className="mt-4 border-t border-line pt-4 text-sm">
                {order.delivery === "retiro" ? (
                  <p><span className="text-ink-mute">Retira en:</span> {pickup?.name} · {pickup?.address}</p>
                ) : address ? (
                  <p>
                    <span className="text-ink-mute">Despacho a:</span> {address.street} {address.number}
                    {address.apartment ? `, ${address.apartment}` : ""}, {address.commune}, {address.region}
                    {address.notes && <span className="block text-ink-soft">“{address.notes}”</span>}
                    {address.recipient_name && (
                      <span className="mt-2 block rounded-xl bg-leaf/10 px-3 py-2">
                        🎁 <b>Recibe:</b> {address.recipient_name}
                        {address.recipient_phone && (
                          <>
                            {" · "}
                            <a href={`tel:${address.recipient_phone}`} className="underline-offset-4 hover:underline">
                              {address.recipient_phone}
                            </a>
                          </>
                        )}
                      </span>
                    )}
                  </p>
                ) : null}
              </div>
            </Card>
          )}
          <Card title="Historial">
            <ol className="space-y-3 text-sm">
              {(events ?? []).map((e) => {
                const d = e.data as Record<string, string>;
                return (
                  <li key={e.id} className="flex gap-3">
                    <span className="mt-1.5 size-2 shrink-0 rounded-full bg-ink-mute" />
                    <span>
                      <span className="font-medium">{EVENT_LABELS[e.type] ?? e.type}</span>
                      {d.a && <span className="text-ink-soft"> → {d.a.replace("_", " ")}</span>}
                      {d.nota && <span className="block text-accent-deep">{d.nota}</span>}
                      {d.por && <span className="block text-xs text-ink-mute">{d.por}</span>}
                      <span className="block text-xs text-ink-mute">{fmtDateTime(e.created_at)}</span>
                    </span>
                  </li>
                );
              })}
            </ol>
          </Card>
        </div>
      </div>
    </>
  );
}

/** Desglose de la utilidad del pedido (mismo cálculo que la columna de Admin → Pedidos) */
function ProfitCard({ p, channel }: { p: OrderProfit; channel: string }) {
  const money = (n: number) => (n < 0 ? `−${clp(-n)}` : clp(n));
  const rows: [string, number][] = [
    ["Productos cobrados (con IVA y descuentos)", p.gross],
    ["IVA", -p.iva],
    ["Costo neto de los productos", -p.productCost],
    [`Comisión de Mercado Pago${channel === "feria" ? " (feria)" : ""}`, -p.commission],
    ...(p.shippingPaid ? ([["Despacho gratis que paga la tienda", -p.shippingPaid]] as [string, number][]) : []),
  ];
  return (
    <Card title="Utilidad" actions={p.margin !== null ? <Pill tone={p.profit < 0 ? "bad" : "ok"}>{Math.round(p.margin * 100)} % de margen</Pill> : undefined}>
      <dl className="space-y-2 text-sm" data-testid="utilidad-pedido">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4">
            <dt className="text-ink-soft">{label}</dt>
            <dd className="tabular-nums">{money(value)}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-4 border-t border-line pt-2 text-base font-medium">
          <dt>Utilidad</dt>
          <dd className={`tabular-nums ${p.profit < 0 ? "text-danger-deep" : ""}`}>{money(p.profit)}</dd>
        </div>
      </dl>
      {p.missingCost && <p className="mt-3 rounded-xl bg-crema/15 px-3 py-2 text-sm">Falta el costo de algún producto (se contó como $0): ingrésalo en Productos.</p>}
      <p className="mt-3 text-xs text-ink-mute">
        El envío que paga el cliente se traspasa a Blue Express. No incluye embalaje, publicidad{channel === "feria" ? " ni los gastos de la jornada de feria" : ""}.
      </p>
    </Card>
  );
}
