"use client";

import { useEffect, useState } from "react";
import { clp } from "@/lib/catalog-utils";
import { currentSource } from "@/lib/track";
import { isWelcomeSource, welcomeUnitPrice } from "@/lib/welcome";

/**
 * Junto al precio: cuánto queda con el descuento de bienvenida, solo para quien llegó por un canal
 * con bienvenida (QR de la feria o anuncio de Meta). Al pagar, el servidor confirma que sea su
 * primera compra online.
 */
export function WelcomePrice({ priceClp, pct }: { priceClp: number; pct: number }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lectura única desde localStorage
    setShow(isWelcomeSource(currentSource()));
  }, []);
  if (!show) return null;
  return (
    <p className="mt-2 inline-flex flex-wrap items-baseline gap-x-2 rounded-xl bg-leaf/10 px-3 py-1.5 text-sm" data-testid="precio-bienvenida">
      <b className="text-base font-semibold text-leaf tabular-nums">{clp(welcomeUnitPrice(priceClp, pct))}</b>
      <span className="text-ink-soft">en tu primera compra (−{pct} %, se aplica al pagar)</span>
    </p>
  );
}
