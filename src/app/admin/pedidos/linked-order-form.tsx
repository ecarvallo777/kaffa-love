"use client";

import { useState } from "react";
import { ActionForm } from "@/components/admin/action-form";
import { btn, field } from "@/components/admin/ui";
import { addLinkedOrderAction } from "./actions";

type Product = { id: string; name: string; type: string; priceClp: number; stock: number | null };
type Row = { productId: string; qty: number; unitPriceClp: number; grind: string | null };

const TYPES: Record<string, string> = { cafe: "Café", accesorio: "Accesorios", promocion: "Promociones" };
const GRINDS = [
  ["grano", "En grano"],
  ["fina", "Fina"],
  ["media", "Media"],
  ["gruesa", "Gruesa"],
] as const;
const clp = (n: number) => `$${Math.round(n).toLocaleString("es-CL")}`;

/** Productos para un cobro aparte: el precio se puede cambiar (por ejemplo, al de una promo) */
export function LinkedOrderForm({ orderId, products, pickup }: { orderId: string; products: Product[]; pickup: boolean }) {
  const [rows, setRows] = useState<Row[]>([{ productId: "", qty: 1, unitPriceClp: 0, grind: null }]);
  const [shipping, setShipping] = useState(0);
  const byId = new Map(products.map((p) => [p.id, p]));
  const set = (i: number, patch: Partial<Row>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const lines = rows.filter((r) => r.productId);
  const total = lines.reduce((s, r) => s + r.unitPriceClp * r.qty, 0) + shipping;

  return (
    <ActionForm action={addLinkedOrderAction} confirm="¿Crear el cobro aparte? Se reserva el stock de estos productos hasta que venza el plazo." className="space-y-3" resetOnSuccess>
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="lines" value={JSON.stringify(lines)} />
      {rows.map((r, i) => {
        const p = byId.get(r.productId);
        return (
          <div key={i} className="grid grid-cols-2 items-center gap-2 sm:grid-cols-[1fr_110px_70px_110px]">
            <select
              className={`${field} col-span-2 sm:col-span-1`}
              value={r.productId}
              aria-label="Producto"
              onChange={(e) => {
                const np = byId.get(e.target.value);
                set(i, { productId: e.target.value, unitPriceClp: np?.priceClp ?? 0, grind: np?.type === "cafe" ? (r.grind ?? "grano") : null });
              }}
            >
              <option value="">Elige un producto…</option>
              {Object.entries(TYPES).map(([t, l]) => (
                <optgroup key={t} label={l}>
                  {products
                    .filter((x) => x.type === t)
                    .map((x) => (
                      <option key={x.id} value={x.id} disabled={x.stock !== null && x.stock <= 0}>
                        {x.name} · {clp(x.priceClp)}
                        {x.stock !== null && x.stock <= 0 ? " (sin stock)" : ""}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
            {p?.type === "cafe" ? (
              <select className={field} value={r.grind ?? "grano"} onChange={(e) => set(i, { grind: e.target.value })} aria-label="Molienda">
                {GRINDS.map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
            ) : (
              <span className="hidden sm:block" />
            )}
            <input type="number" min={1} max={50} value={r.qty} onChange={(e) => set(i, { qty: Math.max(1, Number(e.target.value) || 1) })} aria-label="Cantidad" className={field} />
            <input
              inputMode="numeric"
              value={r.unitPriceClp}
              onChange={(e) => set(i, { unitPriceClp: Number(e.target.value.replace(/\D/g, "")) || 0 })}
              aria-label="Precio unitario"
              title="Precio por unidad (puedes cambiarlo)"
              className={field}
            />
          </div>
        );
      })}
      <button type="button" onClick={() => setRows((r) => [...r, { productId: "", qty: 1, unitPriceClp: 0, grind: null }])} className="text-sm text-accent hover:underline">
        + Otro producto
      </button>

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Envío</span>
          <input name="shipping" inputMode="numeric" value={shipping} onChange={(e) => setShipping(Number(e.target.value.replace(/\D/g, "")) || 0)} className={field} />
          <span className="mt-1 block text-xs text-ink-mute">{pickup ? "0 si lo retira junto con el pedido." : "0 si va en el mismo despacho."}</span>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Plazo para pagar (horas)</span>
          <input name="hours" type="number" min={1} max={168} defaultValue={48} className={field} />
          <span className="mt-1 block text-xs text-ink-mute">El stock queda reservado ese tiempo.</span>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">Motivo (solo para ti)</span>
          <input name="note" maxLength={300} placeholder="Ej.: filtros a precio de la promo" className={field} />
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
        <p className="text-sm">
          Total a cobrar: <b className="tabular-nums">{clp(total)}</b>
        </p>
        <button className={btn.primary} disabled={!lines.length}>
          Crear cobro y mensaje
        </button>
      </div>
      <p className="text-xs text-ink-mute">
        Se crea un pedido aparte con su enlace de pago y el mensaje para WhatsApp queda en Admin → Mensajes. Si el cliente no paga, vence solo y el stock vuelve; si lo
        cancelas, no se le avisa.
      </p>
    </ActionForm>
  );
}
