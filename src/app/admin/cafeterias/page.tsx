import Link from "next/link";
import { connection } from "next/server";
import { requireStaff } from "@/lib/auth";
import { B2B_STATUS, b2bLabel, getB2bConfig, getB2bRequests, type B2bRequest, type B2bStatus } from "@/lib/b2b";
import { splitAddress } from "@/lib/b2b-orders";
import { REGIONES } from "@/lib/chile";
import { getCatalog } from "@/lib/catalog";
import { clp, displayName } from "@/lib/catalog-utils";
import { getProductCosts } from "@/lib/costs";
import { fmtDateTime } from "@/lib/format";
import { grindLabel } from "@/lib/grinds";
import { getSettings } from "@/lib/settings";
import { ActionForm } from "@/components/admin/action-form";
import { Card, Empty, Field, PageHeader, Pill, Table, btn, field } from "@/components/admin/ui";
import { createB2bOrderAction, resendB2bAccessAction, saveB2bConfigAction, setB2bStatusAction } from "./actions";
import { getB2bClients } from "@/lib/b2b-clients";
import { createAdminClient } from "@/lib/supabase/admin";

export const metadata = { title: "Cafeterías" };

/** Gramos de las bolsas de la tienda: el costo por kilo sale del costo de cada bolsa */
const kgCost = (bagCost: number | undefined, weightG: number | null | undefined) => (bagCost && weightG ? Math.round((bagCost * 1000) / weightG) : null);

export default async function CafeteriasAdminPage() {
  await requireStaff(["admin"]);
  await connection();
  const [config, requests, catalog, costs, settings, clients] = await Promise.all([getB2bConfig(), getB2bRequests(), getCatalog(), getProductCosts(), getSettings(), getB2bClients()]);
  // Cuenta activa = el cliente ya creó su contraseña
  const { data: accounts } = clients.length
    ? await createAdminClient().from("customers").select("id, auth_user_id").in("id", clients.map((c) => c.customerId))
    : { data: [] };
  const hasAccount = new Set((accounts ?? []).filter((a) => a.auth_user_id).map((a) => a.id as string));
  // Pedidos creados de cada cafetería (por RUT: también cuenta los de antes de tener cuenta)
  const statsOf = (rut: string) => {
    const done = requests.filter((r) => r.business.rut === rut && r.orderId);
    return { orders: done.length, kg: done.reduce((s, r) => s + r.quote.kg, 0), total: done.reduce((s, r) => s + r.quote.totalClp, 0), last: done.map((r) => r.createdAt).sort().at(-1) ?? null };
  };
  const coffees = catalog.products.filter((p) => p.type === "cafe");
  const open = requests.filter((r) => r.status === "nueva" || r.status === "confirmada" || r.status === "despachada");
  const sorted = [...requests].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <>
      <PageHeader
        title="Cafeterías"
        description="Venta por kilo a cafeterías, con factura y pago por transferencia. Los pedidos llegan desde kaffalove.cl/cafeterias y se confirman a mano: no reservan stock ni se cobran solos."
      />

      <div className="flex flex-col gap-6">
        <Card className="order-2" title={`Cafeterías aprobadas${clients.length ? ` · ${clients.length}` : ""}`}>
          <p className="mb-4 text-sm text-ink-soft">
            Una cafetería queda aprobada al crear su primer pedido pagado, y le llega el correo para crear su contraseña. Con su sesión
            iniciada, kaffalove.cl/cafeterias le muestra el formulario con sus datos y su último pedido ya cargados.
          </p>
          {!clients.length ? (
            <Empty>Aún no hay cafeterías aprobadas.</Empty>
          ) : (
            <Table>
              <thead>
                <tr>
                  <th>Cafetería</th>
                  <th>Pedidos</th>
                  <th>Kilos</th>
                  <th>Total con IVA</th>
                  <th>Último</th>
                  <th>Cuenta</th>
                </tr>
              </thead>
              <tbody>
                {[...clients]
                  .sort((a, b) => a.business.name.localeCompare(b.business.name, "es"))
                  .map((c) => {
                    const st = statsOf(c.business.rut);
                    return (
                      <tr key={c.customerId} className="align-top">
                        <td>
                          <p className="font-medium">{c.business.name}</p>
                          <p className="text-xs text-ink-mute">
                            RUT {c.business.rut} · {c.contact.name} · {c.email}
                          </p>
                        </td>
                        <td className="tabular-nums">{st.orders}</td>
                        <td className="tabular-nums">{st.kg}</td>
                        <td className="tabular-nums">{clp(st.total)}</td>
                        <td className="whitespace-nowrap text-xs">{st.last ? fmtDateTime(st.last) : "—"}</td>
                        <td>
                          {hasAccount.has(c.customerId) ? (
                            <Pill tone="ok">Activa</Pill>
                          ) : (
                            <ActionForm action={resendB2bAccessAction} className="flex flex-wrap items-center gap-2">
                              <input type="hidden" name="customerId" value={c.customerId} />
                              <Pill tone="wait">Sin contraseña</Pill>
                              <button className="text-xs underline underline-offset-4">{c.accessSentAt ? "Reenviar acceso" : "Enviar acceso"}</button>
                              {c.accessSentAt && <span className="text-xs text-ink-mute">Enviado {fmtDateTime(c.accessSentAt)}</span>}
                            </ActionForm>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </Table>
          )}
        </Card>
        <Card
          className="order-3"
          title="Precios y condiciones"
          actions={
            config.active ? (
              <Link href="/cafeterias" target="_blank" className="text-sm underline underline-offset-4">
                Ver página ↗
              </Link>
            ) : (
              <Pill>Oculta</Pill>
            )
          }
        >
          <ActionForm action={saveB2bConfigAction} className="space-y-5">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="active" defaultChecked={config.active} className="size-4 accent-accent" /> Publicar la página y aceptar pedidos
            </label>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Precio por volumen desde (kg)" hint="Por pedido, sumando todos los cafés">
                <input name="volumeKg" type="number" min={1} defaultValue={config.volumeKg} className={field} />
              </Field>
              <Field label="Despacho gratis en la RM desde (kg)" hint="Bajo eso, tarifa de Blue Express">
                <input name="freeShippingKg" type="number" min={1} defaultValue={config.freeShippingKg} className={field} />
              </Field>
            </div>
            <div className="space-y-4">
              {coffees.map((p) => {
                const price = config.prices.find((x) => x.productId === p.id);
                const cost = kgCost(costs[p.id], p.weight_g);
                const margin = (net: number | undefined) => (cost && net ? `${clp(net - cost)}/kg · ${Math.round(((net - cost) / net) * 100)} %` : null);
                return (
                  <fieldset key={p.id} className="rounded-2xl border border-line p-4">
                    <legend className="px-1 text-sm font-medium">{displayName(p).title}</legend>
                    <input type="hidden" name="productId" value={p.id} />
                    <p className="text-xs text-ink-mute">
                      Costo neto {cost ? `${clp(cost)}/kg` : "sin ingresar"} ({p.weight_g ?? "?"} g por bolsa) · en la tienda {clp(Math.round((p.price_clp * 1000) / (p.weight_g || 250) / (1 + settings.ivaPct / 100)))}/kg neto
                    </p>
                    <div className="mt-2 grid grid-cols-2 gap-3">
                      <Field label="Neto por kg" hint={margin(price?.netKg) ?? "Vacío = no se ofrece"}>
                        <input name={`netKg:${p.id}`} inputMode="numeric" defaultValue={price?.netKg ?? ""} className={field} />
                      </Field>
                      <Field label={`Neto por kg desde ${config.volumeKg} kg`} hint={margin(price?.netKgVolume) ?? undefined}>
                        <input name={`netKgVolume:${p.id}`} inputMode="numeric" defaultValue={price?.netKgVolume ?? ""} className={field} />
                      </Field>
                    </div>
                  </fieldset>
                );
              })}
            </div>
            <button className={btn.primary}>Guardar</button>
          </ActionForm>
        </Card>

        <Card className="order-1" title={`Pedidos${open.length ? ` · ${open.length} por atender` : ""}`}>
          {!sorted.length ? (
            <Empty>Aún no llegan pedidos de cafeterías.</Empty>
          ) : (
            <Table>
              <thead>
                <tr>
                  <th>Pedido</th>
                  <th>Cafetería</th>
                  <th>Kilos</th>
                  <th>Total con IVA</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((r) => (
                  <tr key={r.id} className="align-top">
                    <td className="whitespace-nowrap">
                      <p className="font-medium">{b2bLabel(r.number)}</p>
                      <p className="text-xs text-ink-mute">{fmtDateTime(r.createdAt)}</p>
                    </td>
                    <td>
                      <details>
                        <summary className="cursor-pointer font-medium">{r.business.name}</summary>
                        <div className="mt-2 space-y-1 text-xs text-ink-soft">
                          <p>
                            RUT {r.business.rut} · {r.business.giro}
                          </p>
                          <p>
                            {r.business.address}, {r.business.commune}, {r.business.region}
                          </p>
                          <p>
                            {r.contact.name} · <a href={`mailto:${r.contact.email}`} className="underline">{r.contact.email}</a> ·{" "}
                            <a href={`https://wa.me/${r.contact.phone.replace(/\D/g, "")}`} target="_blank" rel="noopener noreferrer" className="underline">
                              {r.contact.phone}
                            </a>
                          </p>
                          <p>
                            {r.delivery === "retiro" ? "Retiro en tienda" : `Despacho${r.deliveryAddress ? ` a ${r.deliveryAddress}` : " a la dirección de facturación"}`}
                          </p>
                          <ul className="mt-1">
                            {r.lines.map((l) => (
                              <li key={l.productId}>
                                {l.name}: {l.kg} kg, {grindLabel(l.grind)?.toLowerCase()} · {clp(l.netKg)}/kg = {clp(l.netClp)}
                              </li>
                            ))}
                          </ul>
                          <p>
                            Neto {clp(r.quote.productsNetClp)} · IVA {clp(r.quote.ivaClp)} · {r.delivery === "retiro" ? "retiro" : "despacho"}{" "}
                            {r.delivery === "retiro" || r.quote.freeShipping ? "gratis" : r.quote.shippingClp === null ? "por confirmar" : clp(r.quote.shippingClp)}
                          </p>
                          {r.notes && <p>Comentarios: {r.notes}</p>}
                        </div>
                      </details>
                    </td>
                    <td className="tabular-nums">{r.quote.kg}</td>
                    <td className="tabular-nums">{clp(r.quote.totalClp)}</td>
                    <td>
                      {r.orderId ? (
                        <Link href={`/admin/pedidos/${r.orderId}`} className="font-medium underline underline-offset-4">
                          Pedido #{String(r.orderNumber).padStart(5, "0")} →
                        </Link>
                      ) : (
                        <div className="space-y-2">
                          <ActionForm action={setB2bStatusAction} className="flex items-center gap-2">
                            <input type="hidden" name="id" value={r.id} />
                            <Pill tone={B2B_STATUS[r.status].tone}>{B2B_STATUS[r.status].label}</Pill>
                            <select name="status" defaultValue={r.status} className="h-9 rounded-lg border border-line bg-white px-2 text-xs">
                              {(["nueva", "confirmada", "descartada"] as B2bStatus[]).map((s) => (
                                <option key={s} value={s}>
                                  {B2B_STATUS[s].label}
                                </option>
                              ))}
                            </select>
                            <button className="text-xs underline underline-offset-4">Cambiar</button>
                          </ActionForm>
                          {r.status !== "descartada" && <CreateOrderForm r={r} />}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}

/** Cuando llega la transferencia: crea el pedido pagado (despacho con calle y número separados para Blue Express) */
function CreateOrderForm({ r }: { r: B2bRequest }) {
  const a = splitAddress(r.deliveryAddress || r.business.address);
  return (
    <details className="rounded-xl border border-line bg-paper/60 p-3">
      <summary className="cursor-pointer text-sm font-medium">Crear pedido (transferencia recibida)</summary>
      <ActionForm action={createB2bOrderAction} confirm={`¿Llegó la transferencia de ${r.business.name}? Se crea el pedido como pagado.`} className="mt-3 space-y-3">
        <input type="hidden" name="id" value={r.id} />
        {r.delivery === "despacho" ? (
          <>
            <div className="grid grid-cols-[1fr_6rem] gap-2">
              <Field label="Calle"><input name="street" required defaultValue={a.street} className={field} /></Field>
              <Field label="Número"><input name="number" required defaultValue={a.number} className={field} /></Field>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Depto u oficina"><input name="apartment" defaultValue={a.apartment} className={field} /></Field>
              <Field label="Comuna"><input name="commune" required defaultValue={r.business.commune} className={field} /></Field>
            </div>
            <Field label="Región">
              <select name="region" defaultValue={r.business.region} className={field}>
                {REGIONES.map((x) => (
                  <option key={x} value={x}>{x}</option>
                ))}
              </select>
            </Field>
            <Field label="Despacho cobrado (con IVA)" hint={r.quote.freeShipping ? "Gratis por ser 5 kg o más en la RM" : "Lo que calculó la página; cámbialo si acordaron otro"}>
              <input name="shippingClp" inputMode="numeric" defaultValue={r.quote.shippingClp ?? 0} className={field} />
            </Field>
          </>
        ) : (
          <p className="text-xs text-ink-soft">Retiro en tienda, sin costo.</p>
        )}
        <p className="text-xs text-ink-mute">Total de la solicitud: {clp(r.quote.totalClp)}. El pedido queda pagado, sin comisión de Mercado Pago y con canal «Cafeterías».</p>
        <button className={btn.primary}>Crear pedido pagado</button>
      </ActionForm>
    </details>
  );
}
