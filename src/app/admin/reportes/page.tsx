import { connection } from "next/server";
import Link from "next/link";
import { clp } from "@/lib/catalog-utils";
import { fmtDate } from "@/lib/format";
import { grindLabel } from "@/lib/grinds";
import { sourceName } from "@/lib/source";
import { CHECKOUT_STEP_LABELS, getReport, PERIODS, type Channel, type PeriodKey, type Report } from "@/lib/reports";
import { Card, PageHeader } from "@/components/admin/ui";
import { HBars, Legend, StackedColumns, TableView } from "@/components/admin/charts";
import { SERIES_COLORS } from "@/lib/chart-colors";

export const metadata = { title: "Reportes" };

const PERIOD_LABEL: Record<PeriodKey, string> = { mes: "Este mes", mes_ant: "Mes anterior", "7d": "7 días", "30d": "30 días", "90d": "90 días", "12m": "12 meses" };
const CHANNEL_LABEL: Record<Channel, string> = { todos: "Todo", online: "Tienda online", feria: "Feria" };
const money = (n: number) => (n < 0 ? `− ${clp(-n)}` : clp(n));
const pct = (n: number | null) => (n === null ? "—" : `${Math.round(n * 100)} %`);

export default async function ReportsPage({ searchParams }: PageProps<"/admin/reportes">) {
  await connection();
  const sp = await searchParams;
  const period = (Object.keys(PERIODS) as PeriodKey[]).includes(sp.p as PeriodKey) ? (sp.p as PeriodKey) : "30d";
  const channel: Channel = sp.c === "online" || sp.c === "feria" ? sp.c : "todos";
  const r = await getReport(period, channel);
  const href = (p: PeriodKey, c: Channel) => `/admin/reportes?p=${p}&c=${c}`;
  const showOnline = channel !== "feria";
  const showFair = channel !== "online";

  return (
    <>
      <PageHeader
        title="Reportes"
        description={`Del ${fmtDate(r.from)} al ${fmtDate(r.to)}, comparado con ${period === "mes" ? "el mismo tramo del mes anterior" : period === "mes_ant" ? "el mes previo" : "el período anterior de igual duración"}.`}
      />

      {/* Filtros: una fila arriba de todo */}
      <div className="mb-6 flex flex-wrap items-center gap-2">
        {(Object.keys(PERIODS) as PeriodKey[]).map((p) => (
          <Link key={p} href={href(p, channel)} className={`rounded-full border px-3 py-1.5 text-sm ${p === period ? "border-ink bg-ink text-paper" : "border-line hover:border-ink"}`}>
            {PERIOD_LABEL[p]}
          </Link>
        ))}
        <span className="mx-2 h-5 w-px bg-line" />
        {(Object.keys(CHANNEL_LABEL) as Channel[]).map((c) => (
          <Link key={c} href={href(period, c)} className={`rounded-full border px-3 py-1.5 text-sm ${c === channel ? "border-ink bg-ink text-paper" : "border-line hover:border-ink"}`}>
            {CHANNEL_LABEL[c]}
          </Link>
        ))}
      </div>

      {(r.missingCost.length > 0 || r.commissionsMissing) && (
        <p className="mb-6 rounded-2xl bg-crema/15 px-4 py-3 text-sm text-[#8a5a1c]">
          La utilidad es aproximada:{" "}
          {r.missingCost.length > 0 && <>faltan costos de {r.missingCost.slice(0, 4).join(", ")}{r.missingCost.length > 4 ? ` y ${r.missingCost.length - 4} más` : ""} (<Link href="/admin/productos" className="underline">Productos</Link>). </>}
          {r.commissionsMissing && <>Falta la comisión de Mercado Pago (<Link href="/admin/configuracion" className="underline">Configuración</Link>).</>}
        </p>
      )}

      {r.staffPurchases.orders > 0 && (
        <p className="mb-6 text-sm text-ink-mute">
          No incluye {r.staffPurchases.orders} {r.staffPurchases.orders === 1 ? "compra" : "compras"} del equipo a precio costo ({clp(r.staffPurchases.total)}): no son ventas a clientes y no cuentan en la utilidad ni en el margen.
        </p>
      )}

      {/* Indicadores */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Tile label="Ventas" value={clp(r.current.gross)} now={r.current.gross} before={r.previous.gross} />
        <Tile
          label="Utilidad neta"
          value={clp(r.net.current.profit)}
          now={r.net.current.profit}
          before={r.net.previous.profit}
          hint={
            r.missingCost.length
              ? "Aprox.: faltan costos"
              : `Margen ${pct(r.current.net > 0 ? r.net.current.profit / r.current.net : null)} · ${channel === "todos" ? "con publicidad y gastos" : channel === "online" ? "con publicidad" : "con el stand"}`
          }
        />
        <Tile label="Pedidos y ventas" value={String(r.current.orders)} now={r.current.orders} before={r.previous.orders} />
        <Tile label="Ticket promedio" value={clp(r.avgTicket)} now={r.avgTicket} before={r.prevAvgTicket} />
        <Tile label="Unidades vendidas" value={String(r.current.units)} now={r.current.units} before={r.previous.units} />
      </div>

      <Insights r={r} />

      <div className="mt-6 grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <Card title={`Ventas por ${r.bucketUnit}`}>
          {r.current.orders ? (
            <StackedColumns
              caption={`Ventas por ${r.bucketUnit} y canal`}
              cols={r.series.map((b) => ({
                key: b.key,
                label: b.label,
                values: [
                  ...(showOnline ? [{ key: "online", label: "Tienda online", value: b.online, color: SERIES_COLORS.online }] : []),
                  ...(showFair ? [{ key: "feria", label: "Feria", value: b.feria, color: SERIES_COLORS.feria }] : []),
                ],
              }))}
            />
          ) : (
            <Empty />
          )}
        </Card>

        <Card title="Utilidad del período">
          <dl className="divide-y divide-line text-sm">
            {(
              [
                ["Ventas (con IVA)", r.current.gross],
                ["IVA", -r.current.iva],
                ["Costo de productos", -r.current.productCost],
                ["Comisión Mercado Pago", -r.current.commission],
                ["Gastos de ferias", -r.current.expenses],
                ...(r.net.current.freeShipping ? [["Despacho gratis que pagó la tienda", -r.net.current.freeShipping]] : []),
              ] as [string, number][]
            ).map(([l, v]) => (
              <div key={l} className="flex justify-between py-2">
                <dt className="text-ink-soft">{l}</dt>
                <dd className="tabular-nums">{v < 0 ? `− ${clp(-v)}` : clp(Math.abs(v))}</dd>
              </div>
            ))}
            <div className="flex justify-between py-2 font-medium">
              <dt>Utilidad de ventas</dt>
              <dd className="tabular-nums">{money(r.current.profit - r.net.current.freeShipping)}</dd>
            </div>
            {r.net.current.opex.map((x) => (
                <div key={x.category} className="flex justify-between py-2">
                  <dt className="text-ink-soft">{x.category === "Publicidad" && r.net.current.meta?.spend ? "Publicidad (Meta: gasto de los días del período)" : x.category}</dt>
                  <dd className="tabular-nums">− {clp(x.clp)}</dd>
                </div>
              ))}
            <div className="flex items-baseline justify-between pt-3">
              <dt className="font-display text-lg">Utilidad neta</dt>
              <dd className={`font-display text-2xl tabular-nums ${r.net.current.profit < 0 ? "text-danger-deep" : "text-leaf"}`}>{money(r.net.current.profit)}</dd>
            </div>
          </dl>
          {r.net.current.meta && r.net.current.meta.topUps > 0 && (
            <p className="mt-3 text-xs text-ink-mute">
              Recargas de saldo de Meta pagadas en el período: {clp(r.net.current.meta.topUps)}. No se restan: se cuenta lo que la campaña gastó cada día (presupuesto diario y el gasto real que
              anotes en{" "}
              <Link href="/admin/marketing" className="underline">
                Marketing
              </Link>
              ).
            </p>
          )}
          <p className="mt-3 text-xs text-ink-mute">
            {channel === "todos" ? (
              <>
                Los gastos del negocio salen del libro de gastos de Mercado Pago (con IVA), desde el {fmtDate(r.net.ledgerFrom)}. No se restan Mercadería (ya está en el costo), Feria, Envíos ni
                Comisiones, que se calculan arriba.
                {r.net.current.unclassified > 0 && (
                  <>
                    {" "}
                    Hay <b>{clp(r.net.current.unclassified)}</b> en pagos sin clasificar que no se restaron: clasifícalos en{" "}
                    <Link href="/admin/gastos" className="underline">
                      Gastos
                    </Link>
                    .
                  </>
                )}
              </>
            ) : channel === "online" ? (
              "La publicidad (Meta) se carga a la tienda online, desde el libro de gastos de Mercado Pago. Los gastos generales (software, insumos, transporte…) solo se restan en «Todo»."
            ) : (
              "El gasto de la feria es el stand y lo demás de cada jornada («Gastos de ferias»), su equivalente a la publicidad de la tienda. Los gastos generales solo se restan en «Todo»."
            )}
          </p>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card title="Productos que más venden">
          {r.products.length ? (
            <>
              <HBars
                caption="Ventas por producto"
                items={r.products.slice(0, 8).map((p) => ({ label: p.name, value: p.revenue, note: `${p.units} u. · margen ${pct(p.margin)}` }))}
              />
              <TableView
                headers={["Producto", "Unidades", "Ventas", "Utilidad bruta", "Margen"]}
                rows={r.products.map((p) => [p.name, p.units, clp(p.revenue), p.profit === null ? "sin costo" : clp(p.profit), pct(p.margin)])}
              />
            </>
          ) : (
            <Empty />
          )}
        </Card>

        <Card title="Moliendas preferidas">
          {r.grinds.some((g) => g.units) ? (
            <HBars
              caption="Unidades de café por molienda"
              unit="units"
              items={r.grinds.map((g) => ({ label: grindLabel(g.grind) ?? g.grind, value: g.units, note: pct(g.units / Math.max(1, r.grinds.reduce((s, x) => s + x.units, 0))) }))}
            />
          ) : (
            <Empty />
          )}
          <p className="mt-4 text-xs text-ink-mute">Útil para planificar cuánto moler de cada tipo antes de cada tueste o feria.</p>
        </Card>
      </div>

      {showOnline && (
        <div className="mt-6 grid gap-6 xl:grid-cols-3">
          <Card title="Embudo de la tienda online">
            <Funnel f={r.funnel} v={r.visitors} exits={r.checkoutExits} errors={r.checkoutErrors} />
          </Card>
          <Card title="Clientes online">
            <dl className="grid grid-cols-2 gap-3 text-center">
              {(
                [
                  ["Compraron", r.customers.buyers],
                  ["Nuevos", r.customers.newBuyers],
                  ["Volvieron", r.customers.returning],
                  ["Compraron 2+ veces", pct(r.customers.repeatRate)],
                ] as [string, string | number][]
              ).map(([l, v]) => (
                <div key={l} className="rounded-xl bg-paper-2 p-3">
                  <dt className="text-xs text-ink-mute">{l}</dt>
                  <dd className="font-display text-2xl tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 text-xs text-ink-mute">“Volvieron”: ya habían comprado antes de este período.</p>
          </Card>
          <Card title="Dónde están los clientes">
            {r.communes.length ? (
              <>
                <HBars caption="Ventas online por comuna" items={r.communes.map((c) => ({ label: c.name, value: c.revenue, note: `${c.orders} ped.` }))} />
                <p className="mt-3 text-xs text-ink-mute">
                  Retiro {r.delivery.retiro} · despacho {r.delivery.despacho} pedidos.
                </p>
              </>
            ) : (
              <Empty />
            )}
          </Card>
          <Card title="Correos automáticos" className="xl:col-span-3">
            <Automations items={r.automations} />
          </Card>
          <Card title="De dónde llegan los clientes" className="xl:col-span-3">
            <Sources items={r.sources} />
          </Card>
        </div>
      )}

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card title="Ventas por día de la semana">
          {r.current.orders ? (
            <StackedColumns
              height={160}
              caption="Ventas por día de la semana y canal"
              cols={r.weekdays.map((w) => ({
                key: w.day,
                label: w.day,
                values: [
                  ...(showOnline ? [{ key: "online", label: "Tienda online", value: w.online, color: SERIES_COLORS.online }] : []),
                  ...(showFair ? [{ key: "feria", label: "Feria", value: w.feria, color: SERIES_COLORS.feria }] : []),
                ],
              }))}
            />
          ) : (
            <Empty />
          )}
        </Card>
        {showFair && (
          <Card title="Horas de más venta en feria">
            {r.fairHours.length ? (
              <HBars
                caption="Ventas de feria por hora"
                color={SERIES_COLORS.feria}
                items={r.fairHours.map((h) => ({ label: `${String(h.hour).padStart(2, "0")}:00 – ${String(h.hour + 1).padStart(2, "0")}:00`, value: h.revenue, note: `${h.sales} ${h.sales === 1 ? "venta" : "ventas"}` }))}
              />
            ) : (
              <Empty />
            )}
          </Card>
        )}
      </div>

      {showFair && (
        <Card title="Ferias del período: ¿cuáles conviene repetir?" className="mt-6">
          {r.fairs.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="text-xs text-ink-mute uppercase">
                  <tr><th className="py-2">Feria</th><th className="py-2 text-right">Ventas</th><th className="py-2 text-right">Ticket prom.</th><th className="py-2 text-right">Utilidad</th><th className="py-2 text-right">Margen</th><th className="py-2 text-right">Utilidad / hora</th></tr>
                </thead>
                <tbody>
                  {r.fairs.map((f) => (
                    <tr key={f.id} className="border-t border-line">
                      <td className="py-2">
                        <Link href={`/admin/ferias/${f.id}`} className="font-medium underline-offset-4 hover:underline">{f.name}</Link>
                        <span className="block text-xs text-ink-mute">{fmtDate(f.date)}{!f.hasExpenses && " · sin gastos ingresados"}</span>
                      </td>
                      <td className="py-2 text-right tabular-nums">{clp(f.gross)}</td>
                      <td className="py-2 text-right tabular-nums">{clp(f.avgTicket)}</td>
                      <td className={`py-2 text-right font-medium tabular-nums ${f.profit < 0 ? "text-danger-deep" : "text-leaf"}`}>{clp(f.profit)}</td>
                      <td className="py-2 text-right tabular-nums">{f.missingCosts ? <span className="text-xs text-[#8a5a1c]">faltan costos</span> : pct(f.margin)}</td>
                      <td className="py-2 text-right tabular-nums">{f.perHour === null ? "—" : clp(f.perHour)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty />
          )}
        </Card>
      )}

      <div className="mt-6">
        <Legend items={[{ label: "Tienda online", color: SERIES_COLORS.online }, { label: "Feria", color: SERIES_COLORS.feria }]} />
      </div>
    </>
  );
}

function Tile({ label, value, now, before, hint }: { label: string; value: string; now: number; before: number; hint?: string }) {
  const delta = before ? (now - before) / Math.abs(before) : null;
  return (
    <div className="rounded-2xl border border-line bg-white/60 p-5">
      <p className="text-xs tracking-[0.14em] text-ink-mute uppercase">{label}</p>
      <p className="mt-2 font-display text-3xl tabular-nums">{value}</p>
      <p className="mt-1 text-sm">
        {delta === null ? (
          <span className="text-ink-mute">Sin período anterior</span>
        ) : (
          <span className={delta >= 0 ? "text-leaf" : "text-accent-deep"}>
            {delta >= 0 ? "▲" : "▼"} {Math.abs(Math.round(delta * 100))} % <span className="text-ink-mute">vs. período anterior</span>
          </span>
        )}
      </p>
      {hint && <p className="text-sm text-ink-soft">{hint}</p>}
    </div>
  );
}

function Funnel({ f, v, exits, errors }: { f: Report["funnel"]; v: Report["visitors"]; exits: Report["checkoutExits"]; errors: Report["checkoutErrors"] }) {
  // Visitantes únicos (anónimos) y luego pedidos: el último paso compara con quienes iniciaron el pago
  const steps: [string, number][] = [
    ["Vieron un producto", v.viewed],
    ["Agregaron al carrito", v.added],
    ["Llegaron al pago", v.checkout],
    ["Pagaron", f.paid],
  ];
  const max = Math.max(1, ...steps.map((s) => s[1]));
  return (
    <div data-testid="embudo">
      <ul className="space-y-3">
        {steps.map(([l, n], i) => {
          const prev = i > 0 ? steps[i - 1][1] : null;
          return (
            <li key={l}>
              <div className="flex justify-between text-sm">
                <span className="text-ink-soft">{l}</span>
                <span className="tabular-nums">
                  {n}
                  {prev ? <span className="text-xs text-ink-mute"> ({pct(n / prev)} del paso anterior)</span> : null}
                </span>
              </div>
              <div className="mt-1 h-3 rounded-r-[4px] bg-paper-2">
                <div className="h-3 rounded-r-[4px]" style={{ width: `${(n / max) * 100}%`, backgroundColor: SERIES_COLORS.online }} />
              </div>
            </li>
          );
        })}
      </ul>
      <p className="mt-4 text-sm">
        <b className="tabular-nums">{f.abandoned}</b> <span className="text-ink-soft">de {f.created} pedidos se abandonaron (la reserva venció sin pago).</span>
      </p>
      {exits.length > 0 && (
        <div className="mt-5 border-t border-line pt-4" data-testid="salidas-pago">
          <p className="text-sm font-medium">Dónde se fueron del pago sin pagar</p>
          <ul className="mt-2 space-y-1 text-sm">
            {exits.map((x) => (
              <li key={x.paso} className="flex justify-between gap-3">
                <span className="text-ink-soft">
                  {CHECKOUT_STEP_LABELS[x.paso] ?? x.paso}
                  {x.avgShipping !== null && <span className="text-xs text-ink-mute"> · despacho mostrado {clp(x.avgShipping)} en promedio</span>}
                </span>
                <span className="tabular-nums">{x.visitors}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {errors.length > 0 && (
        <div className="mt-4" data-testid="errores-pago">
          <p className="text-sm font-medium">Errores que vieron al apretar Pagar</p>
          <ul className="mt-2 space-y-1 text-sm">
            {errors.map((x) => (
              <li key={x.error} className="flex justify-between gap-3">
                <span className="text-ink-soft">{x.error}</span>
                <span className="tabular-nums">{x.times}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="mt-2 text-xs text-ink-mute">Visitantes únicos por navegador, sin datos personales. Medición desde el lanzamiento de esta función; dónde se fueron del pago, desde el 19-12-2026.</p>
    </div>
  );
}

function Automations({ items }: { items: Report["automations"] }) {
  const names = { abandono: "Carrito abandonado", recompra: "Recompra" } as const;
  return (
    <div className="overflow-x-auto" data-testid="automatizaciones">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-ink-mute">
            <th className="pb-2 font-normal">Correo</th>
            <th className="pb-2 text-right font-normal">Enviados</th>
            <th className="pb-2 text-right font-normal">Clics</th>
            <th className="pb-2 text-right font-normal">Compras</th>
            <th className="pb-2 text-right font-normal">Ventas</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {items.map((a) => (
            <tr key={a.kind}>
              <td className="py-2">{names[a.kind]}</td>
              <td className="py-2 text-right tabular-nums">{a.sent}</td>
              <td className="py-2 text-right tabular-nums">{a.clicks}</td>
              <td className="py-2 text-right tabular-nums">{a.purchases}</td>
              <td className="py-2 text-right tabular-nums">{clp(a.revenue)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-ink-mute">
        Compras: el cliente pagó un pedido online dentro de 7 días después del correo. Se activan en Configuración → Correos automáticos.
      </p>
    </div>
  );
}

function Sources({ items }: { items: Report["sources"] }) {
  if (!items.length) return <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-ink-mute">Sin visitas ni ventas online en este período.</p>;
  return (
    <div className="overflow-x-auto" data-testid="canales">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-ink-mute">
            <th className="pb-2 font-normal">Canal</th>
            <th className="pb-2 text-right font-normal">Visitantes</th>
            <th className="pb-2 text-right font-normal">Pedidos pagados</th>
            <th className="pb-2 text-right font-normal">Ventas</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {items.map((s) => (
            <tr key={s.source}>
              <td className="py-2">{sourceName(s.source)}</td>
              <td className="py-2 text-right tabular-nums">{s.visitors}</td>
              <td className="py-2 text-right tabular-nums">{s.orders}</td>
              <td className="py-2 text-right tabular-nums">{clp(s.revenue)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-ink-mute">
        El canal sale de los enlaces etiquetados (por ejemplo, el QR de feria con <code>?utm_source=feria</code>) o del sitio de donde llegó la persona, y se recuerda por 30 días.
        Los pedidos anteriores a esta medición aparecen como «Directo o sin dato».
      </p>
    </div>
  );
}

/** Conclusiones automáticas: lo que conviene mirar o hacer */
function Insights({ r }: { r: Report }) {
  const out: string[] = [];
  const top = r.products[0];
  if (top && r.current.gross > 0) out.push(`${top.name} es tu producto estrella: ${pct(top.revenue / r.current.gross)} de las ventas del período.`);
  const lowMargin = r.products.filter((p) => p.margin !== null && p.margin < 0.2);
  if (lowMargin.length) out.push(`Margen bajo (menos de 20 %) en ${lowMargin.map((p) => p.name).slice(0, 3).join(", ")}: revisa precio o costo.`);
  const totalGrind = r.grinds.reduce((s, g) => s + g.units, 0);
  const topGrind = [...r.grinds].sort((a, b) => b.units - a.units)[0];
  if (totalGrind > 0 && topGrind.units) out.push(`El ${pct(topGrind.units / totalGrind)} del café se pide en molienda ${grindLabel(topGrind.grind)?.toLowerCase()}: tenla lista antes de cada feria y despacho.`);
  if (r.funnel.created >= 3) {
    const rate = r.funnel.abandoned / r.funnel.created;
    if (rate >= 0.25) out.push(`${pct(rate)} de los pedidos online se abandonan antes de pagar: revisa que el correo de carrito abandonado esté activo y mira cuántos recupera.`);
  }
  if (r.visitors.viewed >= 30) {
    const add = r.visitors.added / r.visitors.viewed;
    if (add < 0.05) out.push(`Solo ${pct(add)} de quienes ven un producto lo agrega al carrito: prueba mejores fotos, notas de cata más claras o un precio de entrada.`);
    else if (r.visitors.added >= 10 && r.visitors.checkout / r.visitors.added < 0.4) out.push(`Muchos agregan al carrito pero pocos llegan al pago (${pct(r.visitors.checkout / r.visitors.added)}): el costo de envío suele ser la causa; considera un monto de despacho gratis.`);
  }
  const recovered = r.automations.reduce((s, a) => s + a.revenue, 0);
  const tagged = r.sources.filter((s) => s.source !== "directo" && s.orders > 0);
  if (tagged.length) out.push(`${sourceName(tagged[0].source)} es el canal que más vende (${clp(tagged[0].revenue)} en el período): refuérzalo.`);
  if (recovered > 0) out.push(`Los correos automáticos generaron ${clp(recovered)} en ventas en este período.`);
  const losing = r.fairs.filter((f) => f.profit < 0 && f.hasExpenses);
  if (losing.length) out.push(`${losing.map((f) => f.name).join(", ")} dejó pérdida: evalúa si conviene repetir o negociar el stand.`);
  if (r.fairs.length > 1 && r.fairs[0].profit > 0) out.push(`La feria más rentable fue ${r.fairs[0].name} (${clp(r.fairs[0].profit)} de utilidad).`);
  const bestDay = [...r.weekdays].sort((a, b) => b.online + b.feria - (a.online + a.feria))[0];
  if (bestDay && bestDay.online + bestDay.feria > 0) out.push(`El ${bestDay.day} es el día que más vendes: buen día para publicar en Instagram o lanzar promociones.`);
  if (r.customers.buyers >= 3 && r.customers.repeatRate !== null && r.customers.repeatRate < 0.2) out.push(`Solo ${pct(r.customers.repeatRate)} de los clientes online compró más de una vez: un recordatorio de recompra a los ~18 días ayudaría.`);
  if (!out.length) return null;
  return (
    <Card title="Qué dicen los datos" className="mt-6">
      <ul className="space-y-2 text-sm">
        {out.slice(0, 6).map((t) => (
          <li key={t} className="flex gap-2">
            <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-accent" aria-hidden />
            {t}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Empty() {
  return <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-ink-mute">Sin ventas en este período.</p>;
}
