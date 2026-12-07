import Link from "next/link";
import { fmtDate } from "@/lib/format";
import { currentF29Period, f29Status, getSiiStore, periodLabel, type F29State } from "@/lib/sii";
import { Pill } from "@/components/admin/ui";

export const F29_PILL: Record<F29State, { label: string; tone: "ok" | "wait" | "bad" | "info" }> = {
  presentado: { label: "Presentado", tone: "ok" },
  pendiente: { label: "Pendiente", tone: "info" },
  por_vencer: { label: "Por vencer", tone: "wait" },
  vencido: { label: "Vencido", tone: "bad" },
};

/** Aviso del F29 del mes anterior en el inicio del admin; desaparece al marcarlo como presentado */
export async function F29Banner() {
  const store = await getSiiStore().catch(() => null);
  if (!store) return null;
  const st = f29Status(currentF29Period(), store);
  if (st.state === "presentado") return null;
  const tone = st.state === "vencido" ? "border-danger/40 bg-danger/10" : st.state === "por_vencer" ? "border-crema/60 bg-crema/15" : "border-line bg-paper-2";
  return (
    <Link href={`/admin/compras?mes=${st.period}`} className={`mb-6 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border px-4 py-3 text-sm hover:border-ink ${tone}`}>
      <Pill tone={F29_PILL[st.state].tone}>{F29_PILL[st.state].label}</Pill>
      <span>
        <b>F29 de {periodLabel(st.period)}</b> · vence el {fmtDate(`${st.due}T12:00:00`)}
        {st.daysLeft > 0 ? ` (en ${st.daysLeft} día${st.daysLeft === 1 ? "" : "s"})` : st.daysLeft === 0 ? " (hoy)" : ` (hace ${-st.daysLeft} día${st.daysLeft === -1 ? "" : "s"})`}
      </span>
      <span className="ml-auto text-ink-soft">Ver borrador →</span>
    </Link>
  );
}
