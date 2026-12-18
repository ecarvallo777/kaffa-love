import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getB2bConfig } from "@/lib/b2b";
import { getCatalog } from "@/lib/catalog";
import { getSettings } from "@/lib/settings";
import { getPickupLocations } from "@/lib/pickup";
import { clp, displayName, tastingNotes } from "@/lib/catalog-utils";
import { ProductArt } from "@/components/product-art";
import { Suspense, type ComponentProps } from "react";
import { connection } from "next/server";
import { getCustomer } from "@/lib/customer-auth";
import { getB2bClient } from "@/lib/b2b-clients";
import { B2bForm, type B2bAccount, type B2bCoffee } from "./b2b-form";

export const metadata: Metadata = {
  title: "Café para cafeterías",
  description: "Café de especialidad colombiano en bolsas de 1 kg para cafeterías: precio neto por kilo, factura electrónica y despacho gratis en la RM desde 5 kg.",
};

export default async function CafeteriasPage() {
  const [config, catalog, settings, pickups] = await Promise.all([getB2bConfig(), getCatalog(), getSettings(), getPickupLocations()]);
  const coffees = config.prices
    .map((price) => ({ price, product: catalog.products.find((p) => p.id === price.productId) }))
    .filter((x): x is { price: (typeof config.prices)[number]; product: NonNullable<typeof x.product> } => !!x.product && x.price.netKg > 0);
  if (!config.active || !coffees.length) notFound();

  const iva = (n: number) => Math.round(n * (1 + settings.ivaPct / 100));
  const formCoffees: B2bCoffee[] = coffees.map(({ product }) => ({ productId: product.id, name: displayName(product).title }));

  const formProps: ComponentProps<typeof B2bForm> = {
    coffees: formCoffees,
    terms: { volumeKg: config.volumeKg, freeShippingKg: config.freeShippingKg, ivaPct: settings.ivaPct, prices: coffees.map((c) => c.price) },
    shippingRates: settings.shippingRates,
    communeRates: settings.communeRates,
    pickups,
  };

  return (
    <div className="mx-auto max-w-6xl px-4 pt-12 sm:px-6 sm:pt-16">
      <p className="text-xs tracking-[0.2em] text-accent uppercase">Para cafeterías</p>
      <h1 className="mt-3 max-w-3xl font-display text-4xl leading-[1.05] font-light tracking-tight text-balance sm:text-6xl">
        Café de especialidad para tu <span className="italic">cafetería</span>
      </h1>
      <p className="mt-6 max-w-2xl text-lg leading-relaxed text-ink-soft">
        Cafés colombianos de finca, con puntaje SCA y trazabilidad, en bolsas de 1 kg. Precio neto por kilo, factura electrónica y
        pago por transferencia.
      </p>

      <ul className="mt-10 grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-4">
        {[
          ["Factura electrónica", "Precios netos: el IVA lo recuperas como crédito fiscal"],
          ["Pago por transferencia", "Te enviamos los datos al confirmar el pedido"],
          [`Despacho gratis en la RM`, `Desde ${config.freeShippingKg} kg; a regiones, tarifa de Blue Express`],
          ["Retiro sin costo", pickups[0] ? pickups[0].address : "En nuestra tienda"],
        ].map(([t, d]) => (
          <li key={t} className="bg-paper p-5">
            <p className="font-display text-lg">{t}</p>
            <p className="mt-1 text-sm text-ink-soft">{d}</p>
          </li>
        ))}
      </ul>

      <h2 className="mt-16 font-display text-3xl font-light">Nuestros cafés</h2>
      <p className="mt-2 text-ink-soft">
        Precio por kilo. Desde {config.volumeKg} kg por pedido (sumando todos los cafés) rige el precio por volumen.
      </p>
      <div className="mt-8 grid gap-6 md:grid-cols-3">
        {coffees.map(({ product, price }) => {
          const { title, subtitle } = displayName(product);
          const notes = tastingNotes(product);
          return (
            <article key={product.id} className="overflow-hidden rounded-3xl border border-line bg-paper">
              <div className="relative aspect-[4/3] bg-paper-2">
                <ProductArt product={product} catalog={catalog} />
              </div>
              <div className="p-5">
                <p className="text-[0.7rem] font-medium tracking-[0.16em] text-ink-mute uppercase">
                  {[subtitle, product.variety].filter(Boolean).join(" · ")}
                </p>
                <h3 className="mt-1 font-display text-2xl">{title}</h3>
                <p className="mt-1 text-sm text-ink-soft">
                  {[product.process, product.sca_score ? `SCA ${String(product.sca_score).replace(".", ",")}` : null].filter(Boolean).join(" · ")}
                </p>
                {notes.length > 0 && <p className="mt-1 text-sm text-ink-soft">{notes.join(" · ")}</p>}
                <dl className="mt-4 space-y-2 border-t border-line pt-4 text-sm">
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-ink-soft">1 kg</dt>
                    <dd className="text-right">
                      <span className="font-display text-xl text-ink">{clp(price.netKg)}</span> <span className="text-ink-mute">+ IVA</span>
                      <span className="block text-xs text-ink-mute">{clp(iva(price.netKg))} con IVA</span>
                    </dd>
                  </div>
                  {price.netKgVolume > 0 && price.netKgVolume < price.netKg && (
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="text-ink-soft">Desde {config.volumeKg} kg</dt>
                      <dd className="text-right">
                        <span className="font-display text-xl text-accent">{clp(price.netKgVolume)}</span> <span className="text-ink-mute">+ IVA</span>
                        <span className="block text-xs text-ink-mute">{clp(iva(price.netKgVolume))} con IVA</span>
                      </dd>
                    </div>
                  )}
                </dl>
              </div>
            </article>
          );
        })}
      </div>

      <section id="pedido" className="mt-16">
        <div>
          <h2 className="font-display text-3xl font-light">Haz tu pedido</h2>
          <div className="mt-4 max-w-3xl space-y-3 leading-relaxed text-ink-soft">
            <p>Elige los kilos y la molienda de cada café y deja los datos de facturación.</p>
            <p>
              Te confirmamos disponibilidad y fecha de entrega en un día hábil, por correo o WhatsApp, junto con los datos para la
              transferencia. El pedido se prepara cuando recibimos el pago y emitimos la factura.
            </p>
            <p>¿Quieres probar antes? Escríbenos y coordinamos una muestra.</p>
          </div>
        </div>
        <div className="mt-8">
          <Suspense fallback={<B2bForm {...formProps} />}>
            <AccountForm {...formProps} />
          </Suspense>
        </div>
      </section>
    </div>
  );
}

/** El formulario con la sesión: una cafetería aprobada lo ve con sus datos y su último pedido */
async function AccountForm(props: ComponentProps<typeof B2bForm>) {
  await connection();
  const customer = await getCustomer();
  const client = customer ? await getB2bClient(customer.id) : null;
  const account: B2bAccount | null = client
    ? {
        draft: {
          name: client.business.name,
          rut: client.business.rut,
          giro: client.business.giro,
          address: client.business.address,
          commune: client.business.commune,
          region: client.business.region,
          contactName: client.contact.name,
          email: customer!.email,
          phone: client.contact.phone,
          deliveryAddress: client.deliveryAddress,
          notes: "",
        },
        delivery: client.delivery,
        pickupId: client.pickupId,
        lines: client.lastLines.filter((l) => props.coffees.some((c) => c.productId === l.productId)),
      }
    : null;
  return <B2bForm {...props} account={account} signedIn={!!customer} />;
}
