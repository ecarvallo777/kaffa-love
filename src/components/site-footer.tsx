import { FooterTrees } from "@/components/christmas-decor";
import Link from "next/link";
import { BUSINESS } from "@/lib/legal";
import { Suspense } from "react";
import { getCatalog } from "@/lib/catalog";
import { categoryHref, topCategories } from "@/lib/catalog-utils";
import { getB2bConfig } from "@/lib/b2b";
import { Wordmark } from "@/components/wordmark";

export function SiteFooter() {
  return (
    <footer className="relative mt-24 border-t border-line bg-paper-2 text-ink">
      <FooterTrees />
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-[2fr_1fr_1fr_1fr]">
        <div>
          <Wordmark className="h-10" />
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-ink-soft">
            Café de especialidad tostado en Chile y todo lo necesario para prepararlo bien en casa.
          </p>
        </div>
        <div>
          <h2 className="text-xs tracking-[0.16em] text-ink-mute uppercase">Tienda</h2>
          <ul className="mt-4 space-y-2 text-sm">
            <Suspense>
              <CategoryLinks />
              <B2bLink />
            </Suspense>
          </ul>
        </div>
        <div>
          <h2 className="text-xs tracking-[0.16em] text-ink-mute uppercase">Compra tranquilo</h2>
          <ul className="mt-4 space-y-2 text-sm text-ink-soft">
            <li>Pago con Mercado Pago</li>
            <li>Despacho a domicilio</li>
            <li>Retiro sin costo</li>
            <li>Boleta electrónica</li>
          </ul>
        </div>
        <div>
          <h2 className="text-xs tracking-[0.16em] text-ink-mute uppercase">Información</h2>
          <ul className="mt-4 space-y-2 text-sm">
            <li><Link href="/legal/terminos" className="text-ink-soft hover:text-ink">Términos y condiciones</Link></li>
            <li><Link href="/legal/cambios-y-devoluciones" className="text-ink-soft hover:text-ink">Cambios y devoluciones</Link></li>
            <li><Link href="/legal/privacidad" className="text-ink-soft hover:text-ink">Privacidad</Link></li>
            <li><Link href="/guias" className="text-ink-soft hover:text-ink">Guías</Link></li>
            <li><Link href="/nosotros" className="text-ink-soft hover:text-ink">Nosotros</Link></li>
            <li><Link href="/contacto" className="text-ink-soft hover:text-ink">Contacto</Link></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-line">
        <p className="mx-auto max-w-7xl px-4 py-5 text-xs text-ink-mute sm:px-6">
          © {BUSINESS.legalName} · RUT {BUSINESS.rut} · {BUSINESS.address} · Precios en pesos chilenos con IVA incluido
        </p>
      </div>
    </footer>
  );
}

async function CategoryLinks() {
  const categories = topCategories(await getCatalog());
  return categories.map((c) => (
    <li key={c.id}>
      <Link href={categoryHref(c)} className="text-ink-soft hover:text-ink">
        {c.name}
      </Link>
    </li>
  ));
}

/** Enlace a la venta a cafeterías, solo si la página está publicada */
async function B2bLink() {
  const { active, prices } = await getB2bConfig();
  if (!active || !prices.length) return null;
  return (
    <li>
      <Link href="/cafeterias" className="text-ink-soft hover:text-ink">
        Para cafeterías
      </Link>
    </li>
  );
}
