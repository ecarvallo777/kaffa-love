import type { Metadata } from "next";
import { Suspense } from "react";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Grind } from "@/lib/catalog-types";
import { getCheckoutDraft } from "@/lib/checkout-drafts";
import { RestoreCart } from "./restore-cart";

export const metadata: Metadata = { title: "Recuperar carrito", robots: { index: false } };

/**
 * Enlace de los correos de carrito abandonado y recompra: vuelve a armar el
 * carrito con los productos de un pedido y lleva al carrito (precios y stock
 * se actualizan allí).
 */
export default function RecoverPage(props: PageProps<"/carrito/recuperar">) {
  return (
    <div className="mx-auto max-w-xl px-4 py-20 text-center">
      <Suspense fallback={<p className="text-ink-soft">Preparando tu carrito…</p>}>
        <Recover searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}

async function Recover({ searchParams }: Pick<PageProps<"/carrito/recuperar">, "searchParams">) {
  const sp = await searchParams;
  const orderId = typeof sp.pedido === "string" && /^[0-9a-f-]{36}$/i.test(sp.pedido) ? sp.pedido : null;
  const origen = sp.origen === "recompra" ? "recompra" : "abandono";

  // Carrito guardado en el pago sin llegar a pedido (src/lib/checkout-drafts.ts)
  if (!orderId && typeof sp.borrador === "string") {
    const draft = await getCheckoutDraft(sp.borrador);
    if (!draft) return <RestoreCart items={[]} origen={origen} />;
    const { data: products } = await createAdminClient()
      .from("products")
      .select("id, name, price_clp")
      .in(
        "id",
        draft.items.map((i) => i.productId),
      );
    const byId = new Map((products ?? []).map((p) => [p.id as string, p]));
    const items = draft.items.flatMap((i) => {
      const p = byId.get(i.productId);
      return p ? [{ productId: i.productId, name: p.name as string, priceClp: p.price_clp as number, qty: i.qty, grind: i.grind }] : [];
    });
    return <RestoreCart items={items} origen={origen} />;
  }
  if (!orderId) return <RestoreCart items={[]} origen={origen} />;

  const { data } = await createAdminClient()
    .from("order_items")
    .select("product_id, product_name, unit_price_clp, quantity, grind, orders!inner(channel)")
    .eq("order_id", orderId)
    .eq("orders.channel", "online");
  const items = (data ?? []).map((i) => ({
    productId: i.product_id as string,
    name: i.product_name as string,
    priceClp: i.unit_price_clp as number,
    qty: i.quantity as number,
    grind: (i.grind as Grind | null) ?? null,
  }));
  return <RestoreCart items={items} origen={origen} />;
}
