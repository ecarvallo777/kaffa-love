import { connection } from "next/server";
import { getSettings } from "@/lib/settings";
import { PARCEL_LABEL, PARCEL_SIZES, VOLUMETRIC_DIVISOR, missingDimensions, suggestedBoxSize } from "@/lib/shipping";
import { getCatalog } from "@/lib/catalog";
import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { ActionForm } from "@/components/admin/action-form";
import { Card, Field, PageHeader, btn, field } from "@/components/admin/ui";
import { saveStoreSettings, sendSampleEmails } from "./actions";

export const metadata = { title: "Configuración" };

export default async function SettingsPage() {
  await connection();
  const [s, staff, catalog] = await Promise.all([getSettings(), requireStaff(["admin"], "/admin/configuracion"), getCatalog()]);
  const noDims = catalog.products.filter(missingDimensions);
  return (
    <>
      <PageHeader
        title="Configuración"
        description="Tarifas de despacho, contacto y políticas, impuestos y comisiones. Se aplican al instante."
      />
      <ActionForm action={saveStoreSettings} className="space-y-6">
        <Card title="Tarifas de despacho">
          <p className="mb-4 text-sm text-ink-soft">
            Tarifas de Blue Express con entrega a domicilio desde Santiago (IVA incluido). El tamaño se calcula con el peso y las medidas de
            cada producto (Admin → Productos), como Blue Express: el mayor entre el peso real y el volumétrico (largo × ancho × alto / 4.000).{" "}
            <strong>XS</strong> hasta 0,5 kg, <strong>S</strong> hasta 3 kg, <strong>M</strong> hasta 6 kg y <strong>L</strong> hasta 20 kg.
            Si dejas una talla vacía, se cobra la más cercana.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-sm">
              <thead>
                <tr className="text-left text-xs text-ink-mute uppercase">
                  <th className="py-2">Región</th><th className="py-2">XS</th><th className="py-2">S</th><th className="py-2">M</th><th className="py-2">L</th><th className="py-2">Plazo</th><th className="py-2 text-center">Activa</th>
                </tr>
              </thead>
              <tbody>
                {s.shippingRates.map((r, i) => (
                  <tr key={r.region} className="border-t border-line">
                    <td className="py-2 pr-3">{r.region}</td>
                    <td className="py-2 pr-3"><input name={`xs_${i}`} defaultValue={r.priceXsClp ?? ""} inputMode="numeric" aria-label={`Tarifa XS ${r.region}`} className={`${field} h-9 w-28`} /></td>
                    <td className="py-2 pr-3"><input name={`price_${i}`} aria-label={`Tarifa S ${r.region}`} defaultValue={r.priceClp} inputMode="numeric" className={`${field} h-9 w-28`} /></td>
                    <td className="py-2 pr-3"><input name={`m_${i}`} aria-label={`Tarifa M ${r.region}`} defaultValue={r.priceMClp ?? ""} inputMode="numeric" className={`${field} h-9 w-28`} /></td>
                    <td className="py-2 pr-3"><input name={`l_${i}`} aria-label={`Tarifa L ${r.region}`} defaultValue={r.priceLClp ?? ""} inputMode="numeric" className={`${field} h-9 w-28`} /></td>
                    <td className="py-2 pr-3"><input name={`days_${i}`} defaultValue={r.days} className={`${field} h-9`} /></td>
                    <td className="py-2 text-center"><input type="checkbox" name={`enabled_${i}`} defaultChecked={r.enabled} className="size-4 accent-accent" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3 className="mt-6 font-medium">Comunas con tarifa propia</h3>
          <p className="mb-3 text-sm text-ink-soft">
            Para comunas que Blue Express cobra como otra zona (por ejemplo, la provincia de Palena es zona Extremo, o una comuna rural de la
            Región Metropolitana). Reemplazan la tarifa de su región. Para quitar una, deja el nombre vacío.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="text-left text-xs text-ink-mute uppercase">
                  <th className="py-2">Comuna</th><th className="py-2">XS</th><th className="py-2">S</th><th className="py-2">M</th><th className="py-2">L</th>
                </tr>
              </thead>
              <tbody>
                {[...s.communeRates, ...Array.from({ length: 3 }, () => null)].map((c, i) => (
                  <tr key={i} className="border-t border-line">
                    <td className="py-2 pr-3"><input name={`cname_${i}`} defaultValue={c?.commune ?? ""} placeholder={c ? "" : "Agregar comuna"} aria-label="Comuna" className={`${field} h-9`} /></td>
                    <td className="py-2 pr-3"><input name={`cxs_${i}`} defaultValue={c?.priceXsClp ?? ""} inputMode="numeric" aria-label="Tarifa XS de la comuna" className={`${field} h-9 w-28`} /></td>
                    <td className="py-2 pr-3"><input name={`cs_${i}`} defaultValue={c?.priceClp ?? ""} inputMode="numeric" aria-label="Tarifa S de la comuna" className={`${field} h-9 w-28`} /></td>
                    <td className="py-2 pr-3"><input name={`cm_${i}`} defaultValue={c?.priceMClp ?? ""} inputMode="numeric" aria-label="Tarifa M de la comuna" className={`${field} h-9 w-28`} /></td>
                    <td className="py-2 pr-3"><input name={`cl_${i}`} defaultValue={c?.priceLClp ?? ""} inputMode="numeric" aria-label="Tarifa L de la comuna" className={`${field} h-9 w-28`} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <input type="hidden" name="communeRows" value={s.communeRates.length + 3} />

          <h3 className="mt-6 font-medium">Cajas de despacho</h3>
          <p className="mb-3 text-sm text-ink-soft">
            Para cada pedido se elige la caja más chica en que caben los productos (según el peso y las medidas de cada uno en Productos) y se
            cobra su talla. Blue Express cobra por el peso volumétrico (largo × ancho × alto ÷ {VOLUMETRIC_DIVISOR.toLocaleString("es-CL")}): XS hasta 0,5 kg,
            S hasta 3 kg, M hasta 6 kg y L hasta 20 kg. Si Blue Express te cobra una caja en otra talla, cámbiala aquí. Una bolsa de café sola también va en caja.
            Para quitar una caja, deja el nombre vacío.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="text-left text-xs text-ink-mute uppercase">
                  <th className="py-2">Caja</th><th className="py-2">Largo (cm)</th><th className="py-2">Ancho (cm)</th><th className="py-2">Alto (cm)</th><th className="py-2">Talla</th>
                </tr>
              </thead>
              <tbody>
                {[...s.boxes, null].map((b, i) => (
                  <tr key={i} className="border-t border-line">
                    <td className="py-2 pr-3"><input name={`bname_${i}`} defaultValue={b?.name ?? ""} placeholder={b ? "" : "Agregar caja"} aria-label="Nombre de la caja" className={`${field} h-9`} /></td>
                    <td className="py-2 pr-3"><input name={`bl_${i}`} defaultValue={b?.lengthCm ?? ""} inputMode="decimal" aria-label="Largo" className={`${field} h-9 w-20`} /></td>
                    <td className="py-2 pr-3"><input name={`bw_${i}`} defaultValue={b?.widthCm ?? ""} inputMode="decimal" aria-label="Ancho" className={`${field} h-9 w-20`} /></td>
                    <td className="py-2 pr-3"><input name={`bh_${i}`} defaultValue={b?.heightCm ?? ""} inputMode="decimal" aria-label="Alto" className={`${field} h-9 w-20`} /></td>
                    <td className="py-2 pr-3">
                      <select name={`bsize_${i}`} defaultValue={b?.size ?? "s"} aria-label="Talla" className={`${field} h-9 w-20`}>
                        {PARCEL_SIZES.map((z) => (
                          <option key={z} value={z}>{PARCEL_LABEL[z]}</option>
                        ))}
                      </select>
                      {b && (
                        <span className="mt-1 block text-xs text-ink-mute">
                          {((b.lengthCm * b.widthCm * b.heightCm) / VOLUMETRIC_DIVISOR).toLocaleString("es-CL", { maximumFractionDigits: 2 })} kg vol. · sugiere {PARCEL_LABEL[suggestedBoxSize(b)]}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <input type="hidden" name="boxRows" value={s.boxes.length + 1} />
          {noDims.length > 0 && (
            <div className="mt-4 rounded-xl bg-crema/10 p-3 text-sm" data-testid="sin-medidas">
              <p>
                <b>{noDims.length === 1 ? "1 accesorio grande sin medidas" : `${noDims.length} accesorios grandes sin medidas`}:</b> son los que pueden llenar la
                caja grande. Mídelos en su empaque (largo, ancho y alto) para que la tienda avise bien cuando un pedido no cabe. Lo chico (tazas, filtros,
                café) no hace falta medirlo.
              </p>
              <p className="mt-1">
                {noDims.map((p, i) => (
                  <span key={p.id}>
                    {i > 0 && " · "}
                    <Link href={`/admin/productos/${p.id}`} className="underline">{p.name}</Link>
                  </span>
                ))}
              </p>
            </div>
          )}
          <Field label="Despacho gratis desde (CLP)" hint="Solo para la Región Metropolitana. Déjalo vacío para no ofrecer despacho gratis." className="mt-5 max-w-xs">
            <input name="freeShippingFromClp" defaultValue={s.freeShippingFromClp ?? ""} inputMode="numeric" className={field} />
          </Field>
        </Card>

        <Card title="Contacto y políticas">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Correo de contacto"><input name="contactEmail" type="email" defaultValue={s.contactEmail} className={field} /></Field>
            <Field label="Teléfono / WhatsApp"><input name="contactPhone" defaultValue={s.contactPhone} className={field} /></Field>
            <Field label="Instagram (URL)"><input name="instagram" defaultValue={s.instagram} className={field} /></Field>
            <Field label="Días para cambios y devoluciones" hint="Mínimo 10 (derecho a retracto en compras a distancia).">
              <input name="returnDays" type="number" min={10} defaultValue={s.returnDays} className={field} />
            </Field>
          </div>
        </Card>
        <Card title="Impuestos y comisiones">
          <p className="mb-4 text-sm text-ink-soft">
            Se usan para calcular la utilidad real de cada feria y de la tienda. Revisa las comisiones en tu cuenta de Mercado Pago e
            ingrésalas <b>sin IVA</b> (netas), igual que los costos: el IVA de la comisión se recupera como crédito fiscal. Si la tasa
            ya incluye IVA, divídela por 1,19.
          </p>
          {(s.mpFeriaPct === 0 || s.mpTiendaPct === 0) && (
            <p className="mb-4 rounded-xl bg-crema/15 px-3 py-2 text-sm text-[#8a5a1c]">
              Falta ingresar alguna comisión de Mercado Pago: mientras esté en 0 %, la utilidad aparecerá más alta de lo real.
            </p>
          )}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="IVA (%)" hint="Incluido en los precios.">
              <input name="ivaPct" inputMode="decimal" defaultValue={s.ivaPct} className={field} />
            </Field>
            <Field label="Comisión Point en feria (%)" hint="Mercado Pago Point, sin IVA.">
              <input name="mpFeriaPct" inputMode="decimal" defaultValue={s.mpFeriaPct} className={field} />
            </Field>
            <Field label="Comisión tienda online (%)" hint="Mercado Pago Checkout Pro, sin IVA.">
              <input name="mpTiendaPct" inputMode="decimal" defaultValue={s.mpTiendaPct} className={field} />
            </Field>
          </div>
        </Card>
        <Card title="Bienvenida del QR de feria">
          <p className="mb-4 text-sm text-ink-soft">
            Quien llega escaneando el QR de la feria (<code>kaffalove.cl/?utm_source=feria</code>) ve este descuento en el carrito y en el pago. Se aplica
            solo si su correo no tiene compras online anteriores. Ponlo en 0 para desactivarlo.
          </p>
          <div className="max-w-xs">
            <Field label="Descuento en la primera compra online (%)">
              <input name="welcomePct" type="number" min={0} max={50} defaultValue={s.welcomePct} className={field} />
            </Field>
          </div>
        </Card>
        <Card title="Correos automáticos">
          <p className="mb-4 text-sm text-ink-soft">
            Solo se envían a clientes que aceptaron recibir novedades, una vez por pedido y nunca si ya volvieron a comprar. Cada correo
            incluye un enlace para darse de baja.
          </p>
          <div className="space-y-3">
            <label className="flex items-start gap-3">
              <input type="checkbox" name="emailAbandonedCart" defaultChecked={s.emailAbandonedCart} className="mt-1 size-4 accent-accent" />
              <span>
                <span className="font-medium">Carrito abandonado</span>
                <span className="block text-sm text-ink-soft">Si un pedido vence sin pagarse, unas horas después le recordamos sus productos con un botón para retomar la compra.</span>
              </span>
            </label>
            <label className="flex items-start gap-3">
              <input type="checkbox" name="emailRepurchase" defaultChecked={s.emailRepurchase} className="mt-1 size-4 accent-accent" />
              <span>
                <span className="font-medium">Recordatorio de recompra</span>
                <span className="block text-sm text-ink-soft">Cuando el café de su último pedido debería estar por acabarse, le ofrecemos repetirlo con la misma molienda.</span>
              </span>
            </label>
          </div>
          <div className="mt-4 max-w-xs">
            <Field label="Días después de la compra" hint="Una bolsa de 250 g dura unas 2 a 3 semanas.">
              <input name="repurchaseDays" type="number" min={5} max={90} defaultValue={s.repurchaseDays} className={field} />
            </Field>
          </div>
          <label className="mt-5 flex items-start gap-3">
            <input type="checkbox" name="emailReview" defaultChecked={s.emailReview} className="mt-1 size-4 accent-accent" />
            <span>
              <span className="font-medium">Pedido de reseña</span>
              <span className="block text-sm text-ink-soft">Una semana después de pagar, le pedimos que opine sobre lo que compró en el formulario de la tienda (las reseñas se publican desde Admin → Reseñas). Como máximo una vez cada 90 días por cliente.</span>
            </span>
          </label>
          <div className="mt-4">
            <Field label="Enlace de reseñas en Google (opcional)" hint="En tu perfil de empresa de Google: «Pedir reseñas» → copia el enlace. Después de opinar en la tienda, invitamos al cliente a dejarla también en Google.">
              <input name="reviewUrl" type="url" placeholder="https://g.page/r/…/review" defaultValue={s.reviewUrl} className={field} />
            </Field>
          </div>
        </Card>
        <button className={btn.primary}>Guardar configuración</button>
      </ActionForm>
      <Card title="Ver los correos automáticos" className="mt-6">
        <p className="mb-4 text-sm text-ink-soft">
          Te enviamos un ejemplo de cada uno (carrito abandonado, recompra y reseña), armado con el último pedido online con café. No se envía nada a
          clientes.
        </p>
        <ActionForm action={sendSampleEmails} className="flex flex-wrap items-end gap-3">
          <Field label="Enviar a">
            <input name="to" type="email" required defaultValue={staff.email} className={`${field} min-w-72`} />
          </Field>
          <button className={btn.secondary}>Enviarme ejemplos</button>
        </ActionForm>
      </Card>
    </>
  );
}
