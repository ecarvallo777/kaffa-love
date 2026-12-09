import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth";
import { buildBulkFile } from "@/lib/bluex/carga-masiva";
import { logEvent } from "@/lib/events";

/** Archivo de carga masiva de Blue Express con los pedidos por despachar (Admin → Pedidos) */
export async function GET() {
  const staff = await requireStaff(["admin"]);
  const { file, rows } = await buildBulkFile();
  if (!rows.length) return NextResponse.json({ error: "No hay pedidos por despachar sin número de seguimiento." }, { status: 404 });
  await logEvent("carga_masiva_bx", "order", null, { pedidos: rows.map((r) => r.label), por: staff.email });
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date());
  return new NextResponse(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="blue-express-carga-masiva-${today}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
