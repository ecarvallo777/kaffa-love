import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getCatalog } from "@/lib/catalog";
import type { Catalog, Product } from "@/lib/catalog-types";
import {
  availability,
  bundleDetails,
  categoryById,
  categoryHref,
  clp,
  displayName,
  needsGrind,
  productHref,
  tastingNotes,
} from "@/lib/catalog-utils";
import { ProductArt } from "@/components/product-art";
import { ProductCard } from "@/components/product-card";
import { TastingNotes } from "@/components/tasting-notes";
import { AddToCart } from "@/components/add-to-cart";
import { GrindGuide } from "@/components/grind-guide";
import { RecipeTabs } from "@/components/recipe-card";
import { recipeRatio, recipesForProduct } from "@/lib/recipes";
import { getSettings } from "@/lib/settings";
import { ShippingEstimate } from "@/components/shipping-estimate";
import { WhatsAppHelp } from "@/components/whatsapp-help";
import { WelcomePrice } from "@/components/welcome-price";
import { ReviewsSection, ReviewsSummary } from "@/components/product-reviews";
import { getProductReviews } from "@/lib/reviews";
import { parcelItems, parcelSize, type ParcelItem } from "@/lib/shipping";
export async function generateStaticParams() {
  const catalog = await getCatalog();
  return catalog.products.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata(props: PageProps<"/producto/[slug]">): Promise<Metadata> {
  const { slug } = await props.params;
  const catalog = await getCatalog();
  const p = catalog.products.find((x) => x.slug === slug);
  if (!p) return {};
  const notes = tastingNotes(p);
  return {
    title: p.name,
    description:
      p.description ??
      (notes.length ? `Notas de ${notes.join(", ")}. ${clp(p.price_clp)}.` : `${p.name} · ${clp(p.price_clp)}`),
  };
}

export default function ProductPage(props: PageProps<"/producto/[slug]">) {
  return (
    <Suspense fallback={<ProductSkeleton />}>
      <ProductView params={props.params} />
    </Suspense>
  );
}

async function ProductView({ params }: Pick<PageProps<"/producto/[slug]">, "params">) {
  const { slug } = await params;
  const catalog = await getCatalog();
  const product = catalog.products.find((p) => p.slug === slug);
  if (!product || product.type === "preparado") notFound();

  const { available, maxQty, low } = availability(product, catalog);
  const { title, subtitle } = displayName(product);
  const notes = tastingNotes(product);
  const category = categoryById(catalog, product.category_id);
  const parent = category?.parent_id ? categoryById(catalog, category.parent_id) : null;
  const bundle = product.type === "promocion" ? bundleDetails(product, catalog) : null;
  const isCoffee = product.type === "cafe";
  const [recipes, reviews] = await Promise.all([isCoffee ? recipesForProduct(product.id) : Promise.resolve([]), getProductReviews(product.id)]);

  const eyebrow = isCoffee
    ? [product.origin ?? subtitle, "250 g"].filter(Boolean).join(" · ")
    : bundle
      ? `Promoción · ${bundle.items.length} productos`
      : (category?.name ?? "");

  // Datos estructurados para buscadores (Google Shopping / resultados enriquecidos)
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description: product.description ?? (notes.length ? `Notas de ${notes.join(", ")}` : product.name),
    ...(product.image_urls[0] ? { image: product.image_urls } : {}),
    brand: { "@type": "Brand", name: "Kaffa Love" },
    ...(product.origin ? { countryOfOrigin: product.origin } : {}),
    // Solo reseñas reales de compras verificadas (Admin → Reseñas)
    ...(reviews.count
      ? {
          aggregateRating: { "@type": "AggregateRating", ratingValue: reviews.average, reviewCount: reviews.count, bestRating: 5, worstRating: 1 },
          review: reviews.reviews.slice(0, 5).map((r) => ({
            "@type": "Review",
            reviewRating: { "@type": "Rating", ratingValue: r.rating, bestRating: 5 },
            author: { "@type": "Person", name: r.displayName },
            datePublished: r.createdAt.slice(0, 10),
            ...(r.comment ? { reviewBody: r.comment } : {}),
          })),
        }
      : {}),
    offers: {
      "@type": "Offer",
      price: product.price_clp,
      priceCurrency: "CLP",
      availability: available ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
      url: `/producto/${product.slug}`,
    },
  };

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <nav aria-label="Ruta" className="hidden pt-6 text-sm text-ink-mute sm:block sm:pt-8">
        <Link href="/" className="hover:text-ink">
          Inicio
        </Link>
        {(parent ?? category) && (
          <>
            <span className="mx-2">/</span>
            <Link href={categoryHref((parent ?? category)!)} className="hover:text-ink">
              {(parent ?? category)!.name}
            </Link>
          </>
        )}
      </nav>

      <div className="mt-3 grid gap-5 sm:mt-6 sm:gap-8 md:grid-cols-2 md:gap-12 lg:gap-20">
        {/* Imagen */}
        <div className="md:sticky md:top-32 md:self-start">
          {/* En celular la foto es más baja para que el nombre, el precio y «Agregar» entren en la primera pantalla */}
          <div className="relative aspect-[5/4] overflow-hidden rounded-3xl bg-paper-2 sm:aspect-square">
            <ProductArt
              product={product}
              catalog={catalog}
              className={`max-sm:object-contain ${available ? "" : "opacity-50 grayscale"}`}
            />
            {bundle && bundle.savings > 0 && (
              <span className="absolute top-5 left-5 rounded-full bg-accent px-3 py-1.5 text-sm font-medium text-white">
                Ahorras {clp(bundle.savings)}
              </span>
            )}
          </div>
        </div>

        {/* Compra */}
        <div className="pb-6">
          <p className="text-xs font-medium tracking-[0.2em] text-accent uppercase">{eyebrow}</p>
          <h1 className="mt-3 font-display text-4xl leading-[1.05] font-light tracking-tight text-balance sm:text-5xl">
            {title}
          </h1>
          <ReviewsSummary summary={reviews} />
          <div className="mt-3 flex items-baseline gap-3 sm:mt-5">
            <p className="text-2xl font-medium tabular-nums">{clp(product.price_clp)}</p>
            {bundle && bundle.savings > 0 && (
              <p className="text-ink-mute tabular-nums line-through">{clp(bundle.regular)}</p>
            )}
            <p className="text-sm text-ink-mute">IVA incluido</p>
          </div>
          {available && (
            <Suspense>
              <WelcomePriceLoader priceClp={product.price_clp} />
            </Suspense>
          )}
          <StockLine available={available} low={low} maxQty={maxQty} />
          {notes.length > 0 && (
            <p className="mt-4 font-display text-xl text-ink-soft italic">{notes.join(", ")}</p>
          )}
          {isCoffee && product.sca_score != null && (
            <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-crema/15 px-3 py-1 text-sm font-medium text-ink ring-1 ring-crema/40">
              <span aria-hidden className="text-crema">★</span>
              {Number(product.sca_score).toLocaleString("es-CL", { maximumFractionDigits: 2 })} puntos SCA
              <span className="font-normal text-ink-mute">· café de especialidad</span>
            </p>
          )}

          {product.description && (
            <p className="mt-6 max-w-prose leading-relaxed text-ink-soft">{product.description}</p>
          )}

          <div className="mt-8">
            <AddToCart
              product={{
                id: product.id,
                slug: product.slug,
                name: product.name,
                priceClp: product.price_clp,
                isCoffee: needsGrind(product, catalog),
              }}
              available={available}
              maxQty={maxQty}
              recipes={recipes.map((r) => ({
                id: r.id,
                title: r.title,
                method: r.method,
                grind: r.grind,
                coffeeGrams: r.coffeeGrams,
                waterMl: r.waterMl,
                totalTime: r.totalTime,
              }))}
            />
          </div>

          <ul className="mt-8 divide-y divide-line border-y border-line text-sm">
            <Suspense fallback={<Perk icon="truck" title="Despacho a todo Chile" text="Con Blue Express." />}>
              <ShippingPerkLoader items={parcelItems([{ productId: product.id, qty: 1 }], catalog.products, catalog.bundleItems)} />
            </Suspense>
            <Perk icon="roast" title="Tostado por nosotros en Santiago" text="Despachamos en 24 a 48 horas hábiles." />
            <Perk icon="store" title="Retiro sin costo" text="Elige retiro en persona en el checkout." />
            <Perk icon="lock" title="Pago seguro" text="Con Mercado Pago. La boleta llega desde Mercado Pago." />
          </ul>
          <Suspense>
            <ProductWhatsApp name={product.name} />
          </Suspense>

          {isCoffee && <CoffeeDetails product={product} notes={notes} />}
          {bundle && <BundleContents bundle={bundle} catalog={catalog} />}
          {product.type === "accesorio" && <InPromos product={product} catalog={catalog} />}
        </div>
      </div>

      {isCoffee && (
        <div className={`mt-16 grid gap-6 ${recipes.length ? "lg:grid-cols-[1fr_1.2fr]" : ""}`}>
          {recipes.length > 0 && (
            <RecipeTabs
              productId={product.id}
              recipes={recipes.map((r) => ({
                id: r.id,
                title: r.title,
                method: r.method,
                coffeeGrams: r.coffeeGrams,
                waterMl: r.waterMl,
                ratio: recipeRatio(r),
                temperature: r.temperature,
                grind: r.grind,
                totalTime: r.totalTime,
                steps: r.steps,
                notes: r.notes,
              }))}
            />
          )}
          <GrindGuide compact />
        </div>
      )}

      {!isCoffee && needsGrind(product, catalog) && (
        <div className="mt-16">
          <GrindGuide compact />
        </div>
      )}

      <ReviewsSection summary={reviews} />

      <Related product={product} catalog={catalog} />
    </div>
  );
}

function StockLine({ available, low, maxQty }: { available: boolean; low: boolean; maxQty: number | null }) {
  const [dot, text] = !available
    ? ["bg-ink-mute", "Agotado por ahora"]
    : low && maxQty !== null
      ? ["bg-crema", maxQty === 1 ? "¡Última unidad!" : `Quedan solo ${maxQty} unidades`]
      : ["bg-leaf", "Disponible"];
  return (
    <p className="mt-2 flex items-center gap-2 text-sm text-ink-soft">
      <span className={`size-2 rounded-full ${dot}`} aria-hidden />
      {text}
    </p>
  );
}

async function ShippingPerkLoader({ items }: { items: ParcelItem[] }) {
  const s = await getSettings();
  const size = parcelSize(items, s.boxes);
  const free = s.freeShippingFromClp;
  return (
    <Perk
      icon="truck"
      title="Despacho a todo Chile"
      text={free ? `Gratis en la RM sobre ${clp(free)}. Con Blue Express.` : "Con Blue Express."}
    >
      <ShippingEstimate rates={s.shippingRates.filter((r) => r.enabled)} size={size} freeFromClp={free} className="mt-2" />
    </Perk>
  );
}

/** Precio con el descuento de bienvenida para quien llegó por la feria o por un anuncio */
async function WelcomePriceLoader({ priceClp }: { priceClp: number }) {
  const { welcomePct } = await getSettings();
  return welcomePct > 0 ? <WelcomePrice priceClp={priceClp} pct={welcomePct} /> : null;
}

async function ProductWhatsApp({ name }: { name: string }) {
  const { contactPhone } = await getSettings();
  return <WhatsAppHelp phone={contactPhone} message={`Hola, tengo una duda sobre ${name}`} className="mt-4" />;
}

function Perk({ icon, title, text, children }: { icon: "truck" | "store" | "lock" | "roast"; title: string; text: string; children?: React.ReactNode }) {
  const paths = {
    truck: "M3 7h11v9H3zM14 10h4l3 3v3h-7M7 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM17 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z",
    store: "M4 10v10h16V10M3 10l2-6h14l2 6M3 10h18M10 20v-6h4v6",
    lock: "M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3",
    roast: "M12 3c3.5 2 5 5 5 9s-2.2 8-5 9c-2.8-1-5-5-5-9s1.5-7 5-9ZM12 4c-1.5 3-1.5 6 0 8s1.5 5 0 8",
  };
  return (
    <li className="flex gap-3 py-3.5">
      <svg viewBox="0 0 24 24" className="mt-0.5 size-5 shrink-0 text-ink-soft" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden>
        <path d={paths[icon]} />
      </svg>
      <div className="min-w-0">
        <span className="font-medium">{title}</span>
        <span className="text-ink-soft"> · {text}</span>
        {children}
      </div>
    </li>
  );
}

function CoffeeDetails({ product, notes }: { product: Product; notes: string[] }) {
  const specs = [
    ["Origen", product.origin],
    ["Región", product.region],
    ["Finca", product.farm],
    ["Altura", product.altitude],
    ["Variedad", product.variety],
    ["Proceso", product.process],
    ["Secado", product.drying],
    ["Cosecha", product.harvest],
    ["Puntaje SCA", product.sca_score != null ? `${Number(product.sca_score).toLocaleString("es-CL", { maximumFractionDigits: 2 })} puntos` : null],
    ["Formato", "Bolsa de 250 g"],
  ].filter((s): s is [string, string] => !!s[1]);

  return (
    <div className="mt-10 space-y-8">
      {notes.length > 0 && (
        <div>
          <h2 className="text-xs tracking-[0.16em] text-ink-mute uppercase">Notas de cata</h2>
          <div className="mt-3">
            <TastingNotes notes={notes} size="lg" />
          </div>
        </div>
      )}
      <div>
        <h2 className="text-xs tracking-[0.16em] text-ink-mute uppercase">Ficha</h2>
        <dl className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line">
          {specs.map(([k, v]) => (
            <div key={k} className="bg-paper p-4">
              <dt className="text-xs text-ink-mute">{k}</dt>
              <dd className="mt-1 font-display text-lg">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

function BundleContents({
  bundle,
  catalog,
}: {
  bundle: ReturnType<typeof bundleDetails>;
  catalog: Catalog;
}) {
  return (
    <div className="mt-10">
      <h2 className="text-xs tracking-[0.16em] text-ink-mute uppercase">Qué incluye</h2>
      <ul className="mt-3 divide-y divide-line rounded-2xl border border-line">
        {bundle.items.map(({ product: p, quantity }) => (
          <li key={p.id}>
            <Link href={productHref(p)} className="flex items-center gap-4 p-3 transition-colors hover:bg-paper-2">
              <div className="size-16 shrink-0 overflow-hidden rounded-xl bg-paper-2">
                <ProductArt product={p} catalog={catalog} />
              </div>
              <span className="flex-1">
                {quantity > 1 && <span className="text-ink-mute">{quantity} × </span>}
                {p.name}
              </span>
              <span className="text-sm text-ink-mute tabular-nums">{clp(p.price_clp * quantity)}</span>
            </Link>
          </li>
        ))}
        <li className="flex justify-between p-4 text-sm">
          <span className="text-ink-soft">Por separado</span>
          <span className="tabular-nums line-through">{clp(bundle.regular)}</span>
        </li>
        {bundle.savings > 0 && (
          <li className="flex justify-between p-4 font-medium text-accent">
            <span>Tu ahorro</span>
            <span className="tabular-nums">{clp(bundle.savings)}</span>
          </li>
        )}
      </ul>
    </div>
  );
}

function InPromos({ product, catalog }: { product: Product; catalog: Catalog }) {
  const promos = catalog.products.filter(
    (p) =>
      p.type === "promocion" &&
      catalog.bundleItems.some((b) => b.bundle_id === p.id && b.product_id === product.id) &&
      availability(p, catalog).available,
  );
  if (!promos.length) return null;
  return (
    <div className="mt-10">
      <h2 className="text-xs tracking-[0.16em] text-ink-mute uppercase">Ahorra llevándolo en promoción</h2>
      <ul className="mt-3 space-y-2">
        {promos.map((p) => {
          const { savings } = bundleDetails(p, catalog);
          return (
            <li key={p.id}>
              <Link
                href={productHref(p)}
                className="group flex items-center justify-between gap-4 rounded-2xl border border-line p-4 transition-colors hover:border-ink"
              >
                <span>
                  <span className="block font-display text-lg">{p.name}</span>
                  <span className="text-sm text-ink-soft">
                    {clp(p.price_clp)}
                    {savings > 0 && <span className="text-accent"> · ahorras {clp(savings)}</span>}
                  </span>
                </span>
                <span className="transition-transform group-hover:translate-x-1" aria-hidden>→</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Related({ product, catalog }: { product: Product; catalog: Catalog }) {
  const pool = catalog.products.filter(
    (p) => p.id !== product.id && p.type !== "preparado" && availability(p, catalog).available,
  );
  // Café → accesorios para prepararlo; accesorio/promo → cafés y otras promos
  const related = (
    product.type === "cafe"
      ? [...pool.filter((p) => p.type === "promocion"), ...pool.filter((p) => p.type === "accesorio")]
      : [...pool.filter((p) => p.type === "cafe"), ...pool.filter((p) => p.type === "promocion")]
  ).slice(0, 4);
  if (!related.length) return null;

  return (
    <section className="mt-20">
      <h2 className="font-display text-3xl tracking-tight sm:text-4xl">
        {product.type === "cafe" ? "Para prepararlo" : "Combina bien con"}
      </h2>
      <div className="mt-8 grid grid-cols-2 gap-x-5 gap-y-10 lg:grid-cols-4">
        {related.map((p) => (
          <ProductCard key={p.id} product={p} catalog={catalog} />
        ))}
      </div>
    </section>
  );
}

function ProductSkeleton() {
  return (
    <div className="mx-auto grid max-w-7xl animate-pulse gap-10 px-4 pt-14 sm:px-6 md:grid-cols-2">
      <div className="aspect-square rounded-3xl bg-paper-2" />
      <div className="space-y-4">
        <div className="h-4 w-32 rounded bg-paper-2" />
        <div className="h-12 w-3/4 rounded bg-paper-2" />
        <div className="h-6 w-1/2 rounded bg-paper-2" />
        <div className="mt-8 h-32 rounded-2xl bg-paper-2" />
      </div>
    </div>
  );
}
