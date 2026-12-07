import Link from "next/link";
import { connection } from "next/server";
import { requireStaff } from "@/lib/auth";
import { getPurchases, purchasesConfigured, readingSpendSince, type Purchase } from "@/lib/purchases";
import { driveServiceEmail } from "@/lib/google-drive";
import { clp } from "@/lib/catalog-utils";
import { fmtDate, fmtDateTime, startOfMonthChile } from "@/lib/format";
import { currentF29Period, DOC_TYPES, f29Status, f29Summary, getSiiStore, periodLabel, siiConfigured } from "@/lib/sii";
import { F29_PILL } from "@/components/admin/f29";
import { getTaxMonth, taxPeriods } from "@/lib/tax-month";
import { ActionForm } from "@/components/admin/action-form";
import { Card, Empty, Field, PageHeader, Pill, Stat, Table, btn, field } from "@/components/admin/ui";
import { classifySiiDoc, markF29Presented, savePpm, syncNow, syncSiiNow, unmarkF29 } from "./actions";
import { CATEGORIES } from "@/lib/expense-ledger";
import type { SiiMatch } from "@/lib/tax-month";

const usd = (n: number) => `USD ${n.toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: n < 0.1 ? 3 : 2 })}`;

export const metadata = { title: "Compras" };
// Leer una factura con Claude puede tomar alrededor de un minuto
export const maxDuration = 300;

const STATUS = {
  pendiente: { label: "Por revisar", tone: "wait" },
  aplicada: { label: "Aplicada", tone: "ok" },
  descartada: { label: "Descartada", tone: "neutral" },
  error: { label: "No se pudo leer", tone: "bad" },
  gasto: { label: "Gasto", tone: "neutral" },
} as const;

/** Categorías de gasto para una factura que no es mercadería */
const EXPENSE_CATEGORIES = CATEGORIES.filter((c) => c !== "Mercadería" && c !== "No es gasto" && c !== "Por clasificar");


const todayChile = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date());
const shortPeriod = (p: string) => `${periodLabel(p, false).slice(0, 3)} ${p.slice(2, 4)}`;

export default async function PurchasesPage({ searchParams }: { searchParams: Promise<{ aplicada?: string; mes?: string }> }) {
  await connection();
  await requireStaff(["admin"], "/admin/compras");
  const { aplicada, mes } = await searchParams;
  const f29Period = currentF29Period();
  const period = mes && /^\d{4}-\d{2}$/.test(mes) ? mes : f29Period;

  const [purchases, month, store, periods, tax] = await Promise.all([
    getPurchases(),
    readingSpendSince(startOfMonthChile()),
    getSiiStore(),
    taxPeriods([f29Period]),
    getTaxMonth(period),
  ]);
  const cfg = purchasesConfigured();
  const sii = siiConfigured();
  const pending = purchases.filter((p) => p.status === "pendiente").length;
  const priced = purchases.filter((p) => p.usage?.costUsd != null);
  const avgUsd = priced.length ? priced.reduce((s, p) => s + p.usage!.costUsd!, 0) / priced.length : null;

  const status = f29Status(period, store);
  const summary = f29Summary(period, store);
  const isOpenMonth = period >= todayChile().slice(0, 7);

  return (
    <>
      <PageHeader
        title="Compras"
        description="Facturas de compra por mes, cuadradas con el Registro de Compras y Ventas del SII, y el estado del F29."
        actions={
          <>
            {sii && (
              <ActionForm action={syncSiiNow}>
                <button className={btn.secondary}>Actualizar desde el SII</button>
              </ActionForm>
            )}
            {cfg.drive && cfg.claude && (
              <ActionForm action={syncNow}>
                <button className={btn.secondary}>Revisar Drive ahora</button>
              </ActionForm>
            )}
          </>
        }
      />

      {aplicada && (
        <p role="status" className="mb-6 rounded-xl bg-leaf/10 px-3 py-2 text-sm text-leaf">
          {aplicada === "costo" ? "Costos actualizados. El stock no cambió." : "Compra registrada: se actualizaron los costos y el stock."}
        </p>
      )}

      {(!cfg.drive || !cfg.claude || !sii) && (
        <Card title="Falta conectar" className="mb-6">
          <ul className="list-disc space-y-1 pl-5 text-sm text-ink-soft">
            {!cfg.drive && (
              <li>
                Google Drive: configura <code>GOOGLE_SERVICE_ACCOUNT_JSON</code> y <code>DRIVE_FACTURAS_FOLDER</code> (pasos en docs/PRODUCCION.md).
              </li>
            )}
            {!cfg.claude && (
              <li>
                Lectura de facturas: configura <code>ANTHROPIC_API_KEY</code>.
              </li>
            )}
            {!sii && (
              <li>
                SII: configura <code>SII_CERT_BASE64</code>, <code>SII_CERT_PASSWORD</code> y <code>SII_RUT_EMPRESA</code> (pasos en docs/PRODUCCION.md).
              </li>
            )}
          </ul>
        </Card>
      )}

      {store.lastError && (
        <p role="alert" className="mb-6 rounded-xl bg-danger/10 px-3 py-2 text-sm text-danger-deep">
          La última lectura del SII falló: {store.lastError}
        </p>
      )}

      {/* Meses */}
      <nav aria-label="Mes" className="mb-6 flex flex-wrap gap-2">
        {periods.map((p) => {
          const st = f29Status(p, store);
          const active = p === period;
          return (
            <Link
              key={p}
              href={`/admin/compras?mes=${p}`}
              aria-current={active ? "page" : undefined}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm capitalize ${active ? "border-ink bg-ink text-paper" : "border-line bg-white/70 hover:border-ink"}`}
            >
              {shortPeriod(p)}
              {st.state === "presentado" ? <span aria-label="F29 presentado">✓</span> : p === f29Period ? <span aria-label="F29 pendiente" className="size-2 rounded-full bg-crema" /> : null}
            </Link>
          );
        })}
      </nav>

      {/* F29 del mes */}
      <Card
        title={`F29 de ${periodLabel(period)}`}
        className="mb-6"
        actions={<Pill tone={F29_PILL[status.state].tone}>{F29_PILL[status.state].label}</Pill>}
      >
        {status.mark ? (
          <p className="text-sm">
            Presentado el <b>{fmtDate(`${status.mark.presentedAt}T12:00:00`)}</b>
            {status.mark.folio && <> · folio {status.mark.folio}</>}
            {status.mark.amountClp !== null && <> · pagado {clp(status.mark.amountClp)}</>}
            {status.mark.remanenteClp !== null && <> · remanente para el mes siguiente {clp(status.mark.remanenteClp)}</>}
            <span className="block text-xs text-ink-mute">Marcado por {status.mark.by} el {fmtDateTime(status.mark.markedAt)}.</span>
          </p>
        ) : (
          <p className="text-sm">
            Vence el <b>{fmtDate(`${status.due}T12:00:00`)}</b>
            {isOpenMonth ? (
              <span className="text-ink-soft"> · el mes aún no termina</span>
            ) : status.daysLeft >= 0 ? (
              <span className="text-ink-soft"> · {status.daysLeft === 0 ? "hoy" : `en ${status.daysLeft} día${status.daysLeft === 1 ? "" : "s"}`}</span>
            ) : (
              <span className="text-danger-deep"> · venció hace {-status.daysLeft} día{status.daysLeft === -1 ? "" : "s"}</span>
            )}
          </p>
        )}

        {summary ? (
          <dl className="mt-4 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
            <Row label="Ventas netas" value={summary.ventasNetas} />
            <Row label="IVA débito (ventas)" value={summary.debito} />
            <Row label="IVA crédito (facturas de compra)" value={-summary.credito} />
            <Row
              label={`Remanente del mes anterior${summary.remanenteSource === "f29" ? " (de tu F29)" : summary.remanenteSource === "calculado" ? " (calculado)" : ""}`}
              value={-summary.remanenteAnterior}
            />
            <Row label="IVA a pagar" value={summary.ivaAPagar} strong />
            <Row label="Remanente para el mes siguiente" value={summary.remanenteSiguiente} />
            {summary.ppm !== null ? (
              <Row label={`PPM (${String(store.ppmPct).replace(".", ",")} % de las ventas netas)`} value={summary.ppm} />
            ) : (
              <div className="flex justify-between gap-4 text-ink-mute">
                <dt>PPM</dt>
                <dd>ingresa tu tasa abajo</dd>
              </div>
            )}
            <Row label="Total estimado a pagar" value={summary.total} strong />
          </dl>
        ) : (
          <p className="mt-3 text-sm text-ink-soft">{sii ? "Aún no se lee el RCV de este mes. Usa «Actualizar desde el SII»." : "Conecta el SII para ver el borrador."}</p>
        )}
        {summary && (
          <p className="mt-3 text-xs text-ink-mute">
            Borrador según el Registro de Compras y Ventas del SII. No incluye el reajuste del remanente por UTM ni otros impuestos o retenciones.
            {summary.remanenteSource === "calculado" && " El remanente se calcula encadenando los meses leídos desde el primero (que parte en 0): anota el de la línea 77 de tu F29 para que mande."}{" "}
            Confírmalo con tu contador.
          </p>
        )}

        <div className="mt-5 grid gap-6 border-t border-line pt-5 lg:grid-cols-[1fr_auto]">
          {status.mark ? (
            <ActionForm action={unmarkF29} confirm={`¿Volver el F29 de ${periodLabel(period)} a pendiente?`}>
              <input type="hidden" name="period" value={period} />
              <button className={btn.secondary}>Deshacer «presentado»</button>
            </ActionForm>
          ) : (
            <ActionForm action={markF29Presented} className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5 xl:items-end">
              <input type="hidden" name="period" value={period} />
              <Field label="Fecha de presentación">
                <input type="date" name="presentedAt" required defaultValue={todayChile()} className={field} />
              </Field>
              <Field label="Folio (opcional)">
                <input name="folio" inputMode="numeric" className={field} />
              </Field>
              <Field label="Monto pagado (opcional)">
                <input name="amountClp" inputMode="numeric" placeholder={summary ? String(summary.total) : ""} className={field} />
              </Field>
              <Field label="Remanente, línea 77 (opcional)">
                <input name="remanenteClp" inputMode="numeric" className={field} />
              </Field>
              <button className={`${btn.primary} xl:mb-0.5`}>Marcar como presentado</button>
            </ActionForm>
          )}
          <ActionForm action={savePpm} className="flex items-end gap-2">
            <Field label="Tasa de PPM (%)" className="w-28">
              <input name="ppmPct" inputMode="decimal" defaultValue={store.ppmPct != null ? String(store.ppmPct).replace(".", ",") : ""} placeholder="0,25" className={field} />
            </Field>
            <button className={`${btn.secondary} mb-0.5`}>Guardar</button>
          </ActionForm>
        </div>
      </Card>

      {/* Cruce con el SII */}
      <Card
        title="Facturas del mes en el SII"
        className="mb-6"
        actions={tax.syncedAt ? <span className="text-xs text-ink-mute">Leído {fmtDateTime(tax.syncedAt)}</span> : undefined}
      >
        {!tax.synced ? (
          <p className="text-sm text-ink-soft">Sin datos del SII para este mes.</p>
        ) : tax.sii.length === 0 ? (
          <p className="text-sm text-ink-soft">El SII no registra facturas de compra este mes.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <th>Proveedor</th>
                <th>Documento</th>
                <th>Fecha</th>
                <th className="text-right">Neto</th>
                <th className="text-right">IVA</th>
                <th>Qué es</th>
              </tr>
            </thead>
            <tbody>
              {tax.sii.map((m) => {
                const { doc } = m;
                return (
                <tr key={`${doc.rut}-${doc.tipo}-${doc.folio}`}>
                  <td>
                    <span className="font-medium">{doc.razonSocial}</span>
                    <span className="block text-xs text-ink-mute">RUT {doc.rut}</span>
                  </td>
                  <td>
                    {DOC_TYPES[doc.tipo] ?? `Tipo ${doc.tipo}`} N° {doc.folio}
                  </td>
                  <td>{doc.fecha ? fmtDate(`${doc.fecha}T12:00:00`) : "—"}</td>
                  <td className="text-right tabular-nums">{clp(doc.neto)}</td>
                  <td className="text-right tabular-nums">{clp(doc.iva)}</td>
                  <td>
                    <DocKindCell m={m} />
                  </td>
                </tr>
                );
              })}
            </tbody>
          </Table>
        )}
        {tax.sii.some((m) => !m.kind || (m.kind.kind === "mercaderia" && !m.purchase)) && (
          <p className="mt-3 text-xs text-ink-mute">
            «Por clasificar»: indica si es mercadería o un gasto (se recuerda por proveedor). «Falta subirla»: es mercadería y no está en Compras; sube el PDF a la carpeta de Drive para registrar su costo y stock. Los gastos no se suben: su IVA ya cuenta como crédito por estar en el SII.
          </p>
        )}
        {tax.pendientes.length > 0 && (
          <div className="mt-4 rounded-xl bg-crema/15 p-3 text-sm">
            <b>{tax.pendientes.length} factura(s) sin aceptar ni reclamar.</b> El SII las acepta solas a los 8 días de recibidas; si alguna tiene un error, reclámala antes en sii.cl.
            <ul className="mt-2 space-y-1">
              {tax.pendientes.map((d) => (
                <li key={`${d.rut}-${d.folio}`}>
                  {d.razonSocial} · N° {d.folio} · {clp(d.total)} · recibida {d.recepcion.slice(0, 10)}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      <div className="mb-6 grid gap-4 sm:grid-cols-2">
        <Stat
          label="Pagos del mes en Mercado Pago"
          value={clp(tax.paidClp)}
          hint={tax.paidByCategory.length ? tax.paidByCategory.map(([c, v]) => `${c} ${clp(v)}`).join(" · ") : "Sin pagos registrados en el libro de gastos."}
        />
        <Stat
          label="Facturado por proveedores (SII)"
          value={tax.synced ? clp(tax.invoicedTotal) : "—"}
          hint={
            tax.synced && tax.paidClp > tax.invoicedTotal
              ? `Unos ${clp(tax.paidClp - tax.invoicedTotal)} en pagos sin factura en el SII: pide factura a nombre de la empresa cuando se pueda, así su IVA es crédito.`
              : "Total de las facturas de compra que registra el SII."
          }
        />
      </div>

      {/* Facturas de Compras del mes */}
      <h2 className="mb-3 font-display text-xl">Facturas subidas · {periodLabel(period)}</h2>
      {cfg.drive && (
        <p className="mb-4 text-sm text-ink-soft">
          La carpeta de Drive se revisa cada pocos minutos. Debe estar compartida (como lector) con <code>{driveServiceEmail()}</code>.
          {pending > 0 && (
            <>
              {" "}
              Tienes <b>{pending}</b> factura(s) por revisar{" "}
              {purchases
                .filter((p) => p.status === "pendiente")
                .slice(0, 3)
                .map((p) => (
                  <Link key={p.id} href={`/admin/compras/${encodeURIComponent(p.id)}`} className="mr-2 underline underline-offset-4">
                    {p.supplier || p.fileName}
                  </Link>
                ))}
            </>
          )}
        </p>
      )}
      {tax.notInSii.length > 0 && tax.synced && (
        <p className="mb-4 rounded-xl bg-paper-2 px-3 py-2 text-sm text-ink-soft">
          {tax.notInSii.length} factura(s) de este mes no aparecen en el RCV del SII: puede ser una boleta o un documento no electrónico, o que el SII la registró en otro mes. Solo las del RCV dan crédito fiscal.
        </p>
      )}
      <PurchaseTable purchases={tax.monthPurchases} notInSii={new Set(tax.synced ? tax.notInSii.map((p) => p.id) : [])} />

      {month.reads > 0 && (
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <Stat
            label="Lectura de facturas este mes"
            value={usd(month.usd)}
            hint={`${month.reads} lectura(s), incluidas las fallidas y los reintentos${month.unknown ? ` · ${month.unknown} sin precio conocido` : ""}. Se descuenta de tu saldo en console.anthropic.com.`}
          />
          {avgUsd !== null && <Stat label="Costo promedio por factura" value={usd(avgUsd)} hint={`Según las ${priced.length} factura(s) de la lista.`} />}
        </div>
      )}
    </>
  );
}

function Row({ label, value, strong = false }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? "font-medium" : ""}`}>
      <dt className={strong ? "" : "text-ink-soft"}>{label}</dt>
      <dd className="tabular-nums">{value < 0 ? `−${clp(-value)}` : clp(value)}</dd>
    </div>
  );
}

function PurchaseTable({ purchases, notInSii }: { purchases: Purchase[]; notInSii: Set<string> }) {
  if (purchases.length === 0) return <Empty>No hay facturas subidas de este mes.</Empty>;
  return (
    <Table>
      <thead>
        <tr>
          <th>Proveedor</th>
          <th>Documento</th>
          <th>Fecha</th>
          <th className="text-right">Neto</th>
          <th>Estado</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {purchases.map((p) => {
          const s = STATUS[p.status];
          return (
            <tr key={p.id}>
              <td>
                <span className="font-medium">{p.supplier || p.fileName}</span>
                {p.supplier && <span className="block text-xs text-ink-mute">{p.fileName}</span>}
              </td>
              <td className="capitalize">
                {p.docType.replace("_", " ")}
                {p.folio ? ` N° ${p.folio}` : ""}
              </td>
              <td>{p.date ? fmtDate(`${p.date}T12:00:00`) : fmtDateTime(p.detectedAt)}</td>
              <td className="text-right tabular-nums">{p.netTotalClp !== null ? clp(p.netTotalClp) : "—"}</td>
              <td className="space-x-1">
                <Pill tone={s.tone}>{p.status === "gasto" && p.expenseCategory ? `Gasto · ${p.expenseCategory}` : s.label}</Pill>
                {notInSii.has(p.id) && <Pill tone="neutral">No está en el SII</Pill>}
              </td>
              <td className="text-right">
                <Link href={`/admin/compras/${encodeURIComponent(p.id)}`} className="text-sm underline underline-offset-4">
                  {p.status === "pendiente" ? "Revisar" : "Ver"}
                </Link>
              </td>
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}

/** Estado de una factura del SII y el formulario para decir si es mercadería o gasto */
function DocKindCell({ m }: { m: SiiMatch }) {
  const { doc, purchase, netDiff, kind } = m;
  const href = purchase ? `/admin/compras/${encodeURIComponent(purchase.id)}` : null;
  const pill = !kind ? (
    <Pill tone="info">Por clasificar</Pill>
  ) : kind.kind === "gasto" ? (
    <Pill tone="neutral">Gasto · {kind.category}</Pill>
  ) : !purchase ? (
    <Pill tone="wait">Falta subirla</Pill>
  ) : netDiff !== null ? (
    <Pill tone="bad">
      Neto distinto ({netDiff > 0 ? "+" : ""}
      {clp(netDiff)})
    </Pill>
  ) : (
    <Pill tone="ok">✓ Mercadería · {STATUS[purchase.status].label}</Pill>
  );
  const current = !kind ? "" : kind.kind === "mercaderia" ? "mercaderia" : `gasto:${kind.category}`;
  return (
    <div className="min-w-40">
      {href ? <Link href={href}>{pill}</Link> : pill}
      <details className="mt-1 text-xs" open={!kind}>
        <summary className="cursor-pointer text-ink-mute">{kind ? "Cambiar" : "Clasificar"}</summary>
        <ActionForm action={classifySiiDoc} className="mt-2 space-y-2">
          <input type="hidden" name="rut" value={doc.rut} />
          <input type="hidden" name="tipo" value={doc.tipo} />
          <input type="hidden" name="folio" value={doc.folio} />
          <select name="kind" defaultValue={current} required aria-label={`Qué es la factura ${doc.folio} de ${doc.razonSocial}`} className="h-9 w-full rounded-lg border border-line bg-white px-2 text-sm">
            <option value="" disabled>
              Elige…
            </option>
            <option value="mercaderia">Mercadería (va a Compras)</option>
            <optgroup label="Gasto">
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c} value={`gasto:${c}`}>
                  {c}
                </option>
              ))}
            </optgroup>
          </select>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" name="remember" value="1" defaultChecked /> Todas las de este proveedor
          </label>
          <button className="h-8 rounded-full border border-line bg-white px-3 text-xs font-medium hover:border-ink">Guardar</button>
        </ActionForm>
      </details>
    </div>
  );
}
