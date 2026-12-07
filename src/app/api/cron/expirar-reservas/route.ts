import { NextResponse, type NextRequest } from "next/server";
import { expirePendingOrders } from "@/lib/orders";
import { maintainCartHolds } from "@/lib/cart-holds";
import { reconcilePendingPayments } from "@/lib/payments";
import { runAbandonedCartEmails, runRepurchaseEmails, runReviewEmails } from "@/lib/automations";
import { syncDriveInvoices } from "@/lib/purchases";
import { runWeeklyMarketing } from "@/lib/marketing/agent";
import { publishDueInstagram } from "@/lib/marketing/instagram";
import { syncFairMpExpenses } from "@/lib/fair-mp-expenses";
import { studyNextPendingPrice } from "@/lib/pricing";
import { dailyExpenseSync } from "@/lib/expense-daily";
import { runAdsFollowup } from "@/lib/marketing/ads-followup";
import { purgeOldAttribution } from "@/lib/privacy-requests";
import { dailyRcvSync } from "@/lib/sii";

// Leer una factura nueva con Claude puede tomar alrededor de un minuto
export const maxDuration = 300;

/**
 * Tarea periódica (cron-job.org cada 5 minutos y Vercel Cron una vez al día),
 * con la cabecera Authorization: Bearer <CRON_SECRET>.
 *   1. Confirma pedidos con pagos aprobados en Mercado Pago cuyo aviso no llegó.
 *   2. Libera el stock de pedidos sin pagar cuya reserva venció.
 *   3. Envía los correos automáticos (carrito abandonado, recompra y reseña).
 *   4. Los lunes, prepara el plan de marketing de la semana (src/lib/marketing/agent.ts).
 *   5. Anota como gastos de feria los pagos hechos con Mercado Pago en los días de las jornadas recientes.
 *   5b. Publica en Instagram lo programado desde Admin → Marketing (src/lib/marketing/instagram.ts).
 *   7. Estudia el precio de un producto en cola (Admin → Precios).
 *   8. Correo de seguimiento de los anuncios de Meta (día 3, día 7 y cada lunes).
 *  10. Una vez al día, lee el Registro de Compras y Ventas del SII (src/lib/sii.ts).
 *   9. Borra los datos de atribución de anuncios de más de 30 días (minimización, Ley 21.719).
 *   6. Lee la factura de compra más antigua que aún no se haya leído en Google Drive.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const confirmed = await reconcilePendingPayments();
  const expired = await expirePendingOrders();
  // Reservas de los carritos armados desde el admin (vencidas o de pedidos que no se pagaron)
  const holds = await maintainCartHolds().catch((e) => (console.error("[cron] reservas de carritos:", e), null));
  // Los correos no deben impedir que la tarea responda: un error se informa y sigue
  const abandonEmails = await runAbandonedCartEmails().catch((e) => (console.error("[cron] abandono:", e), 0));
  const repurchaseEmails = await runRepurchaseEmails().catch((e) => (console.error("[cron] recompra:", e), 0));
  const reviewEmails = await runReviewEmails().catch((e) => (console.error("[cron] reseñas:", e), 0));
  const fairExpenses = await syncFairMpExpenses().catch((e) => (console.error("[cron] gastos de feria:", e), null));
  const expenses = await dailyExpenseSync().catch((e) => (console.error("[cron] gastos:", e), null));
  const ads = await runAdsFollowup().catch((e) => (console.error("[cron] anuncios:", e), null));
  const purged = await purgeOldAttribution().catch((e) => (console.error("[cron] atribución:", e), null));
  const sii = await dailyRcvSync().catch((e) => (console.error("[cron] SII:", e), null));
  const instagram = await publishDueInstagram().catch((e) => (console.error("[cron] instagram:", e), null));
  // Plan de marketing (lunes): tarda 1 a 2 minutos, así que esa pasada no lee facturas
  const marketing = await runWeeklyMarketing().catch((e) => (console.error("[cron] marketing:", e), false));
  const invoices = marketing ? null : await syncDriveInvoices(1).catch((e) => (console.error("[cron] facturas:", e), null));
  // Estudio de precio (Admin → Precios): uno por pasada, solo si esta pasada no usó ya a Claude
  const prices = marketing || (invoices && invoices.read > 0) ? null : await studyNextPendingPrice().catch((e) => (console.error("[cron] precios:", e), null));
  return NextResponse.json({ ok: true, confirmed, expired, holds, abandonEmails, repurchaseEmails, reviewEmails, fairExpenses, expenses, instagram, ads, purged, sii, marketing, invoices, prices });
}
