"use client";

import { useState, useTransition } from "react";
import type { Grind } from "@/lib/catalog-types";
import { b2bQuote, type B2bTerms } from "@/lib/b2b-quote";
import { clp } from "@/lib/catalog-utils";
import { REGIONES } from "@/lib/chile";
import { GRINDS } from "@/lib/grinds";
import { rateFor, ratePrice, type CommuneRate } from "@/lib/shipping";
import type { ShippingRate } from "@/lib/settings";
import type { PickupLocation } from "@/lib/pickup";
import Link from "next/link";
import { submitB2bOrder } from "./actions";

export type B2bCoffee = { productId: string; name: string };

type Draft = { name: string; rut: string; giro: string; address: string; commune: string; region: string; contactName: string; email: string; phone: string; deliveryAddress: string; notes: string };

/** Cafetería aprobada con sesión iniciada: sus datos y su último pedido, ya cargados */
export type B2bAccount = {
  draft: Draft;
  delivery: "despacho" | "retiro";
  pickupId: string | null;
  lines: { productId: string; kg: number; grind: Grind }[];
};

const input =
  "h-12 w-full rounded-xl border border-line bg-paper px-4 text-base outline-none transition-colors placeholder:text-ink-mute/70 focus:border-ink";

const empty: Draft = { name: "", rut: "", giro: "", address: "", commune: "", region: "Metropolitana de Santiago", contactName: "", email: "", phone: "", deliveryAddress: "", notes: "" };

export function B2bForm({
  coffees,
  terms,
  shippingRates,
  communeRates,
  pickups,
  account = null,
  signedIn = false,
}: {
  coffees: B2bCoffee[];
  terms: B2bTerms;
  shippingRates: ShippingRate[];
  communeRates: CommuneRate[];
  pickups: PickupLocation[];
  account?: B2bAccount | null;
  /** Hay sesión de cliente (aunque no sea una cafetería aprobada) */
  signedIn?: boolean;
}) {
  const last = (id: string) => account?.lines.find((l) => l.productId === id);
  const [kg, setKg] = useState<Record<string, number>>(() =>
    Object.fromEntries(coffees.map((c, i) => [c.productId, account ? (last(c.productId)?.kg ?? 0) : i === 0 ? 1 : 0])),
  );
  const [grind, setGrind] = useState<Record<string, Grind>>(() => Object.fromEntries(coffees.map((c) => [c.productId, last(c.productId)?.grind ?? ("grano" as Grind)])));
  const [d, setD] = useState<Draft>(account?.draft ?? empty);
  const [delivery, setDelivery] = useState<"despacho" | "retiro">(account?.delivery ?? "despacho");
  const [pickupId, setPickupId] = useState(account?.pickupId && pickups.some((p) => p.id === account.pickupId) ? account.pickupId : (pickups[0]?.id ?? ""));
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = (k: keyof typeof empty, v: string) => setD((x) => ({ ...x, [k]: v }));

  const lines = coffees.map((c) => ({ productId: c.productId, kg: kg[c.productId] ?? 0, grind: grind[c.productId] }));
  // Cálculo barato (3 cafés): se hace en cada render
  const regionRate = shippingRates.find((r) => r.region === d.region && r.enabled);
  const quote = b2bQuote(terms, lines, delivery, d.region, (size) => (regionRate ? ratePrice(rateFor(regionRate, d.commune, communeRates), size) : null));

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    if (!quote.kg) return setError("Elige al menos 1 kg de café.");
    const website = String(new FormData(e.currentTarget).get("website") ?? "");
    start(async () => {
      const res = await submitB2bOrder({ ...d, delivery, pickupId: delivery === "retiro" ? pickupId : null, lines: quote.lines.map(({ productId, kg, grind }) => ({ productId, kg, grind })), website });
      if (res.ok) setDone(res.number);
      else setError(res.error);
    });
  }

  if (done) {
    return (
      <div className="rounded-3xl bg-paper-2 px-6 py-10 text-center" data-testid="b2b-gracias">
        <p className="font-display text-3xl">¡Recibimos tu pedido {done}!</p>
        <p className="mx-auto mt-2 max-w-md text-ink-soft">
          Te enviamos un resumen a tu correo. En un día hábil te confirmamos disponibilidad, fecha de entrega y los datos para la
          transferencia.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-6" data-testid="b2b-form">
      {account ? (
        <p className="rounded-2xl bg-leaf/10 px-4 py-3 text-sm text-ink" data-testid="b2b-cuenta">
          Hola{account.draft.contactName ? ` ${account.draft.contactName.split(" ")[0]}` : ""}: cargamos los datos de <strong className="font-medium">{account.draft.name}</strong> y tu último pedido. Ajusta los kilos y envía.
        </p>
      ) : (
        !signedIn && (
          <p className="text-sm text-ink-soft">
            ¿Ya nos compraste?{" "}
            <Link href="/cuenta?next=/cafeterias" className="text-ink underline underline-offset-4">
              Ingresa a tu cuenta de cafetería
            </Link>{" "}
            y el formulario aparece con tus datos.
          </p>
        )
      )}
      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <div className="space-y-6">
          <fieldset className="rounded-3xl border border-line p-5">
            <legend className="px-1 font-display text-xl">Café</legend>
            <div className="space-y-4">
              {coffees.map((c) => (
                <div key={c.productId} className="grid grid-cols-[6rem_1fr] items-end gap-3 sm:grid-cols-[1fr_5.5rem_12.5rem]">
                  <p className="col-span-2 font-medium sm:col-span-1 sm:pb-3">{c.name}</p>
                  <label className="block">
                    <span className="mb-1 block text-xs text-ink-mute">Kilos</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      inputMode="numeric"
                      value={kg[c.productId] ?? 0}
                      onChange={(e) => setKg((x) => ({ ...x, [c.productId]: Math.max(0, Math.min(100, Math.floor(Number(e.target.value) || 0))) }))}
                      className={input}
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-xs text-ink-mute">Molienda</span>
                    <select value={grind[c.productId]} onChange={(e) => setGrind((x) => ({ ...x, [c.productId]: e.target.value as Grind }))} className={input}>
                      {GRINDS.map((g) => (
                        <option key={g.value} value={g.value}>
                          {g.label} {g.value !== "grano" ? `(${g.methods})` : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              ))}
            </div>
          </fieldset>
          <fieldset className="rounded-3xl border border-line p-5">
            <legend className="px-1 font-display text-xl">Entrega</legend>
            <div className="flex flex-wrap gap-2">
              {(["despacho", "retiro"] as const).map((v) => (
                <label key={v} className={`flex cursor-pointer items-center gap-2 rounded-full border px-4 py-2 text-sm ${delivery === v ? "border-ink bg-ink text-paper" : "border-line"}`}>
                  <input type="radio" name="delivery" value={v} checked={delivery === v} onChange={() => setDelivery(v)} className="sr-only" />
                  {v === "despacho" ? "Despacho" : "Retiro sin costo"}
                </label>
              ))}
            </div>
            {delivery === "despacho" ? (
              <Field label="Dirección de entrega (si es distinta a la de facturación)" className="mt-4">
                <input maxLength={160} value={d.deliveryAddress} onChange={(e) => set("deliveryAddress", e.target.value)} className={input} />
              </Field>
            ) : pickups.length > 1 ? (
              <Field label="Lugar de retiro" className="mt-4">
                <select value={pickupId} onChange={(e) => setPickupId(e.target.value)} className={input}>
                  {pickups.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.address}
                    </option>
                  ))}
                </select>
              </Field>
            ) : (
              pickups[0] && (
                <p className="mt-4 text-sm text-ink-soft">
                  {pickups[0].address} · {pickups[0].hours}
                </p>
              )
            )}
            <Field label="Comentarios (opcional)" className="mt-4">
              <textarea maxLength={1000} rows={3} value={d.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Horario de recepción, frecuencia de compra, máquina que usan…" className="w-full rounded-xl border border-line bg-paper px-4 py-3 text-base outline-none placeholder:text-ink-mute/70 focus:border-ink" />
            </Field>
          </fieldset>
        </div>
        <div className="space-y-6">
          <fieldset className="rounded-3xl border border-line p-5">
            <legend className="px-1 font-display text-xl">Datos de facturación</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Razón social" wide>
                <input required maxLength={120} autoComplete="organization" value={d.name} onChange={(e) => set("name", e.target.value)} className={input} />
              </Field>
              <Field label="RUT de la empresa">
                <input required maxLength={14} placeholder="76.123.456-7" value={d.rut} onChange={(e) => set("rut", e.target.value)} className={input} />
              </Field>
              <Field label="Giro">
                <input required maxLength={120} placeholder="Cafetería" value={d.giro} onChange={(e) => set("giro", e.target.value)} className={input} />
              </Field>
              <Field label="Dirección" wide>
                <input required maxLength={160} autoComplete="street-address" value={d.address} onChange={(e) => set("address", e.target.value)} className={input} />
              </Field>
              <Field label="Región">
                <select required value={d.region} onChange={(e) => set("region", e.target.value)} className={input}>
                  {REGIONES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Comuna">
                <input required maxLength={60} autoComplete="address-level2" value={d.commune} onChange={(e) => set("commune", e.target.value)} className={input} />
              </Field>
            </div>
          </fieldset>
          <fieldset className="rounded-3xl border border-line p-5">
            <legend className="px-1 font-display text-xl">Contacto</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Nombre" wide>
                <input required maxLength={80} autoComplete="name" value={d.contactName} onChange={(e) => set("contactName", e.target.value)} className={input} />
              </Field>
              <Field label="Correo">
                <input required type="email" maxLength={120} autoComplete="email" value={d.email} onChange={(e) => set("email", e.target.value)} className={input} />
              </Field>
              <Field label="WhatsApp">
                <input required type="tel" maxLength={20} autoComplete="tel" inputMode="tel" placeholder="+56 9 1234 5678" value={d.phone} onChange={(e) => set("phone", e.target.value)} className={input} />
              </Field>
            </div>
          </fieldset>
        </div>
      </div>

      {/* Campo trampa para robots: oculto para las personas */}
      <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 opacity-0" />

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem] lg:items-start">
        <div className="rounded-3xl bg-paper-2 p-5" aria-live="polite">
          <dl className="space-y-1.5 text-sm">
            <Row label={`Café (${quote.kg} kg${quote.volume ? ", precio por volumen" : ""})`} value={clp(quote.productsNetClp)} />
            <Row label={`IVA (${terms.ivaPct} %)`} value={clp(quote.ivaClp)} />
            <Row
              label={delivery === "retiro" ? "Retiro" : "Despacho"}
              value={delivery === "retiro" || quote.freeShipping ? "Gratis" : quote.shippingClp === null ? "Por confirmar" : clp(quote.shippingClp)}
            />
            <div className="flex justify-between border-t border-line pt-2 text-base font-medium">
              <dt>Total con IVA</dt>
              <dd>{clp(quote.totalClp)}</dd>
            </div>
          </dl>
          {delivery === "despacho" && !quote.freeShipping && d.region === "Metropolitana de Santiago" && quote.kg > 0 && (
            <p className="mt-3 text-xs text-ink-mute">Con {terms.freeShippingKg - quote.kg} kg más, el despacho en la RM es gratis.</p>
          )}
          {!quote.volume && quote.kg > 0 && (
            <p className="mt-1 text-xs text-ink-mute">Desde {terms.volumeKg} kg rige el precio por volumen.</p>
          )}
        </div>
        <div className="space-y-3">
          {error && (
            <p role="alert" className="rounded-2xl border border-danger/30 bg-danger/5 p-3 text-sm text-danger-deep">
              {error}
            </p>
          )}
          <button disabled={pending} className="inline-flex h-12 w-full items-center justify-center rounded-full bg-ink px-6 font-medium text-paper transition-colors hover:bg-accent disabled:opacity-60">
            {pending ? "Enviando…" : "Enviar pedido"}
          </button>
          <p className="text-center text-xs text-ink-mute">No se cobra nada ahora: pagas por transferencia cuando confirmemos el pedido.</p>
        </div>
      </div>
    </form>
  );
}

function Field({ label, wide, className = "", children }: { label: string; wide?: boolean; className?: string; children: React.ReactNode }) {
  return (
    <label className={`block ${wide ? "sm:col-span-2" : ""} ${className}`}>
      <span className="mb-1.5 block text-sm font-medium">{label}</span>
      {children}
    </label>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ink-soft">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
