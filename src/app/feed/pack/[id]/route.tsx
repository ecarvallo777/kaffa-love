import { ImageResponse } from "next/og";
import { connection } from "next/server";
import { getCatalog } from "@/lib/catalog";
import { bundleCollage, bundleDetails } from "@/lib/catalog-utils";

/*
 * Imagen de un pack para el catálogo de Meta y Google (1200 × 1200): las fotos de sus productos
 * como tarjetas superpuestas, igual que en la tienda. El feed la usa en vez de la foto propia.
 * Sin texto encima (Google rechaza imágenes con promociones escritas).
 */

const SIZE = 1200;
const ROTATIONS = [-6, 2, 7];

export async function GET(_req: Request, ctx: RouteContext<"/feed/pack/[id]">) {
  await connection();
  const { id } = await ctx.params;
  const catalog = await getCatalog();
  const pack = catalog.products.find((p) => p.id === id.replace(/\.png$/, ""));
  if (!pack || !bundleCollage(pack, catalog)) return new Response("No encontrado", { status: 404 });

  const items = bundleDetails(pack, catalog).items.slice(0, 3);
  const three = items.length >= 3;
  const tile = three ? 430 : 540;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          position: "relative",
          background: "radial-gradient(circle at 50% 40%, #f6f0e7 0%, #ede4d5 70%, #e1d4bf 100%)",
        }}
      >
        {/* Sin z-index en ImageResponse: se dibuja al final la tarjeta que va encima (la del medio) */}
        {(three ? [0, 2, 1] : [0, 1]).map((i) => {
          const x = items[i];
          const offset = three ? [-340, 0, 340][i] : [-250, 250][i];
          const dy = three && i === 1 ? -36 : 0;
          return (
            <div
              key={x.product.id}
              style={{
                position: "absolute",
                left: SIZE / 2 - tile / 2 + offset,
                top: SIZE / 2 - tile / 2 + dy,
                display: "flex",
                width: tile,
                height: tile,
                borderRadius: tile * 0.1,
                border: "14px solid #f6f0e7",
                overflow: "hidden",
                boxShadow: "0 40px 70px -24px rgba(60,35,15,0.55)",
                transform: `rotate(${ROTATIONS[i] ?? 0}deg)`,
                background: "#ede4d5",
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse no usa next/image */}
              <img src={x.product.image_urls[0]} alt="" width={tile} height={tile} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
            </div>
          );
        })}
      </div>
    ),
    {
      width: SIZE,
      height: SIZE,
      headers: { "Cache-Control": "public, max-age=86400, s-maxage=86400" },
    },
  );
}
