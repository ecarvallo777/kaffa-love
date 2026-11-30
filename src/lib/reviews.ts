import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cacheLife, cacheTag } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { siteUrl } from "@/lib/env";

/*
 * Reseñas de productos: solo de quienes compraron (enlace firmado por pedido, en el correo
 * «¿Cómo estuvo tu café?»). Quedan pendientes hasta que el equipo las publica en Admin → Reseñas.
 * Por la ley del consumidor no se rechazan por ser negativas: solo si son ofensivas, spam o
 * traen datos personales. Tabla: product_reviews (supabase/migrations/20261130000000_resenas.sql).
 */

export type ReviewStatus = "pendiente" | "publicada" | "rechazada";
export type PublicReview = { id: string; rating: number; comment: string | null; displayName: string; reply: string | null; createdAt: string };
export type ReviewSummary = { count: number; average: number; reviews: PublicReview[] };

/** Pedidos que ya se pueden reseñar (el cliente recibió o retiró el pedido) */
const REVIEWABLE = ["despachado", "listo_retiro", "entregado"];

/** La tabla aún no existe (falta ejecutar la migración): se trata como «sin reseñas» */
const missingTable = (e: { code?: string; message?: string } | null) => !!e && (e.code === "42P01" || e.code === "PGRST205" || /product_reviews/.test(e.message ?? ""));

// Enlace firmado ---------------------------------------------------------------------------

function secret() {
  const s = process.env.UNSUBSCRIBE_SECRET ?? process.env.SUPABASE_SECRET_KEY;
  if (!s) throw new Error("Falta SUPABASE_SECRET_KEY");
  return s;
}

export function reviewToken(orderId: string) {
  return createHmac("sha256", secret()).update(`resena:${orderId}`).digest("base64url").slice(0, 32);
}

export function verifyReviewToken(orderId: string, token: string) {
  const a = Buffer.from(reviewToken(orderId));
  const b = Buffer.from(token ?? "");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function reviewUrl(orderId: string) {
  return `${siteUrl()}/resena/${orderId}?t=${reviewToken(orderId)}`;
}

/** «Ana Pérez Soto» → «Ana P.» */
export function publicName(name: string | null | undefined) {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "Cliente";
  const first = parts[0][0].toUpperCase() + parts[0].slice(1);
  return parts.length > 1 ? `${first} ${parts[1][0].toUpperCase()}.` : first;
}

// Formulario del cliente ---------------------------------------------------------------------

export type ReviewOrder = {
  id: string;
  number: number;
  reviewable: boolean;
  defaultName: string;
  products: { productId: string; name: string; slug: string | null; rating: number | null; comment: string | null; status: ReviewStatus | null }[];
};

export async function getReviewOrder(orderId: string): Promise<ReviewOrder | null> {
  const db = createAdminClient();
  const { data: order } = await db
    .from("orders")
    .select("id, number, status, channel, customers (name), order_items (product_id, product_name, products (slug))")
    .eq("id", orderId)
    .maybeSingle();
  if (!order || order.channel !== "online") return null;
  const { data: existing, error } = await db.from("product_reviews").select("product_id, rating, comment, status").eq("order_id", orderId);
  if (error && !missingTable(error)) throw new Error(error.message);
  const items = order.order_items as unknown as { product_id: string; product_name: string; products: { slug: string } | null }[];
  const seen = new Set<string>();
  const products = items
    .filter((i) => i.product_id && !seen.has(i.product_id) && seen.add(i.product_id))
    .map((i) => {
      const r = existing?.find((x) => x.product_id === i.product_id);
      return { productId: i.product_id, name: i.product_name, slug: i.products?.slug ?? null, rating: r?.rating ?? null, comment: r?.comment ?? null, status: (r?.status as ReviewStatus) ?? null };
    });
  const customer = order.customers as unknown as { name: string | null } | null;
  return { id: order.id, number: order.number, reviewable: REVIEWABLE.includes(order.status), defaultName: publicName(customer?.name), products };
}

export type ReviewInput = { productId: string; rating: number; comment: string };

export async function submitReviews(orderId: string, displayName: string, entries: ReviewInput[]) {
  const order = await getReviewOrder(orderId);
  if (!order) throw new Error("No encontramos el pedido.");
  if (!order.reviewable) throw new Error("Podrás opinar cuando recibas tu pedido.");
  const name = displayName.trim().slice(0, 40) || order.defaultName;
  const rows = entries
    .filter((e) => order.products.some((p) => p.productId === e.productId))
    .filter((e) => Number.isInteger(e.rating) && e.rating >= 1 && e.rating <= 5)
    .map((e) => ({
      product_id: e.productId,
      order_id: orderId,
      rating: e.rating,
      comment: e.comment.trim().slice(0, 1000) || null,
      display_name: name,
      // Si cambia su opinión, vuelve a revisión
      status: "pendiente",
      moderated_at: null,
      moderated_by: null,
      updated_at: new Date().toISOString(),
    }));
  if (!rows.length) throw new Error("Elige las estrellas de al menos un producto.");
  const db = createAdminClient();
  const { data: o } = await db.from("orders").select("customer_id").eq("id", orderId).single();
  const { error } = await db.from("product_reviews").upsert(
    rows.map((r) => ({ ...r, customer_id: o?.customer_id ?? null })),
    { onConflict: "order_id,product_id" },
  );
  if (error) throw new Error(missingTable(error) ? "Las reseñas aún no están habilitadas. Inténtalo en unos días." : error.message);
  return rows.length;
}

// Ficha de producto --------------------------------------------------------------------------

/** Reseñas publicadas de un producto (en caché; se renueva al moderar) */
export async function getProductReviews(productId: string): Promise<ReviewSummary> {
  "use cache";
  cacheLife("hours");
  cacheTag("reviews");
  const { data, error } = await createAdminClient()
    .from("product_reviews")
    .select("id, rating, comment, display_name, reply, created_at")
    .eq("product_id", productId)
    .eq("status", "publicada")
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) {
    if (missingTable(error)) return { count: 0, average: 0, reviews: [] };
    throw new Error(error.message);
  }
  const reviews = (data ?? []).map((r) => ({ id: r.id, rating: r.rating, comment: r.comment, displayName: r.display_name, reply: r.reply, createdAt: r.created_at }));
  const average = reviews.length ? Math.round((reviews.reduce((s, r) => s + r.rating, 0) / reviews.length) * 10) / 10 : 0;
  return { count: reviews.length, average, reviews };
}

// Admin ------------------------------------------------------------------------------------

export type AdminReview = {
  id: string;
  productName: string;
  productSlug: string | null;
  orderNumber: number | null;
  rating: number;
  comment: string | null;
  displayName: string;
  status: ReviewStatus;
  reply: string | null;
  createdAt: string;
};

export async function listReviews(): Promise<{ reviews: AdminReview[]; ready: boolean }> {
  const { data, error } = await createAdminClient()
    .from("product_reviews")
    .select("id, rating, comment, display_name, status, reply, created_at, products (name, slug), orders (number)")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) {
    if (missingTable(error)) return { reviews: [], ready: false };
    throw new Error(error.message);
  }
  return {
    ready: true,
    reviews: (data ?? []).map((r) => {
      const p = r.products as unknown as { name: string; slug: string } | null;
      const o = r.orders as unknown as { number: number } | null;
      return {
        id: r.id,
        productName: p?.name ?? "Producto eliminado",
        productSlug: p?.slug ?? null,
        orderNumber: o?.number ?? null,
        rating: r.rating,
        comment: r.comment,
        displayName: r.display_name,
        status: r.status as ReviewStatus,
        reply: r.reply,
        createdAt: r.created_at,
      };
    }),
  };
}

export async function moderateReview(id: string, status: ReviewStatus, by: string) {
  const { error } = await createAdminClient()
    .from("product_reviews")
    .update({ status, moderated_at: new Date().toISOString(), moderated_by: by })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

export async function replyReview(id: string, reply: string, by: string) {
  const { error } = await createAdminClient()
    .from("product_reviews")
    .update({ reply: reply.trim().slice(0, 1000) || null, moderated_by: by })
    .eq("id", id);
  if (error) throw new Error(error.message);
}
