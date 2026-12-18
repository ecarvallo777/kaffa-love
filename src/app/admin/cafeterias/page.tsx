import Link from "next/link";
import { connection } from "next/server";
import { requireStaff } from "@/lib/auth";
import { B2B_STATUS, b2bLabel, getB2bConfig, getB2bRequests, type B2bStatus } from "@/lib/b2b";
import { getCatalog } from "@/lib/catalog";
import { clp, displayName } from "@/lib/catalog-utils";
import { getProductCosts } from "@/lib/costs";
import { fmtDateTime } from "@/lib/format";
import { grindLabel } from "@/lib/grinds";
import { getSettings } from "@/lib/settings";
import { ActionForm } from "@/components/admin/action-form";
import { Card, Empty, Field, PageHeader, Pill, Table, btn, field } from "@/components/admin/ui";
import { saveB2bConfigAction, setB2bStatusAction } from "./actions";

export const metadata = { title: "Cafeterías" };

/** Gramos de las bolsas de la tienda: el costo por kilo sale del costo de cada bolsa */
const kgCost = (bagCost: number | undefined, weightG: number | null | undefined) => (bagCost && weightG ? Math.round((bagCost * 1000) / weightG) : null);

export default async function CafeteriasAdminPage() {
  await requireStaff(["admin"]);
  await connection();
  const [config, requests, catalog, costs, settings] = await Promise.all([getB2bConfig(), getB2bRequests(), getCatalog(), getProductCosts(), getSettings()]);
  const coffees = catalog.products.filter((p) => p.type === "cafe");
  const open = requests.filter((r) => r.status === "nueva" || r.status === "confirmada" || r.status === "despachada");
  const sorted = [...requests].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <>
      <PageHeader
        title="Cafeterías"
        description="Venta por kilo a cafeterías, con factura y pago por transferencia. Los pedidos llegan desde kaffalove.cl/cafeterias y se confirman a mano: no reservan stock ni se cobran solos."
      />

      <div className="grid gap-6 xl:grid-cols-[1fr_1.3fr]">
        <Card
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

        <Card title={`Pedidos${open.length ? ` · ${open.length} por atender` : ""}`}>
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
                      <ActionForm action={setB2bStatusAction} className="flex items-center gap-2">
                        <input type="hidden" name="id" value={r.id} />
                        <Pill tone={B2B_STATUS[r.status].tone}>{B2B_STATUS[r.status].label}</Pill>
                        <select name="status" defaultValue={r.status} className="h-9 rounded-lg border border-line bg-white px-2 text-xs">
                          {(Object.keys(B2B_STATUS) as B2bStatus[]).map((s) => (
                            <option key={s} value={s}>
                              {B2B_STATUS[s].label}
                            </option>
                          ))}
                        </select>
                        <button className="text-xs underline underline-offset-4">Cambiar</button>
                      </ActionForm>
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
