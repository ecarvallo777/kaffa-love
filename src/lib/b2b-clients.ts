import "server-only";
import { readConfigJson, writeConfigJson } from "@/lib/config-store";
import { createAdminClient } from "@/lib/supabase/admin";
import { emailLayout, escapeHtml, sendEmail } from "@/lib/email";
import { siteUrl } from "@/lib/env";
import type { B2bLine } from "@/lib/b2b-quote";
import type { B2bRequest } from "@/lib/b2b";

/*
 * Cuentas de cafetería. Una cafetería queda APROBADA cuando la tienda crea su primer pedido pagado
 * (llegó la transferencia): recién ahí se sabe que es real. Desde entonces, con su sesión iniciada
 * (la cuenta normal de clientes: correo y contraseña), kaffalove.cl/cafeterias le muestra el
 * formulario con sus datos y su último pedido ya cargados. Cada pedido igual lo confirma la tienda.
 * Se guarda en config/b2b-clientes.json (sin tablas nuevas).
 */

const FILE = "b2b-clientes.json";

export type B2bClient = {
  customerId: string;
  email: string;
  business: B2bRequest["business"];
  contact: { name: string; phone: string };
  delivery: "despacho" | "retiro";
  deliveryAddress: string;
  pickupId: string | null;
  /** Cafés, kilos y molienda del último pedido (para cargarlo de nuevo) */
  lastLines: B2bLine[];
  approvedAt: string;
  approvedBy: string;
  /** Último correo de acceso enviado */
  accessSentAt?: string;
};

export async function getB2bClients(): Promise<B2bClient[]> {
  return readConfigJson<B2bClient[]>(FILE, []);
}

export async function getB2bClient(customerId: string) {
  return (await getB2bClients()).find((c) => c.customerId === customerId) ?? null;
}

/** Aprueba (o actualiza) la cafetería con los datos de una solicitud */
export async function upsertB2bClient(customerId: string, r: B2bRequest, by: string): Promise<{ client: B2bClient; isNew: boolean }> {
  const all = await getB2bClients();
  const prev = all.find((c) => c.customerId === customerId);
  const client: B2bClient = {
    customerId,
    email: r.contact.email,
    business: r.business,
    contact: { name: r.contact.name, phone: r.contact.phone },
    delivery: r.delivery,
    deliveryAddress: r.deliveryAddress,
    pickupId: r.pickupId,
    lastLines: r.lines.map(({ productId, kg, grind }) => ({ productId, kg, grind })),
    approvedAt: prev?.approvedAt ?? new Date().toISOString(),
    approvedBy: prev?.approvedBy ?? by,
    accessSentAt: prev?.accessSentAt,
  };
  await writeConfigJson(FILE, [...all.filter((c) => c.customerId !== customerId), client]);
  return { client, isNew: !prev };
}

async function markAccessSent(customerId: string) {
  const all = await getB2bClients();
  const c = all.find((x) => x.customerId === customerId);
  if (!c) return;
  c.accessSentAt = new Date().toISOString();
  await writeConfigJson(FILE, all);
}

/**
 * Correo de acceso: si aún no tiene contraseña, un enlace para crearla (y entra directo a /cafeterias);
 * si ya tiene cuenta, el aviso de que quedó habilitada como cafetería.
 */
export async function sendB2bAccess(client: B2bClient) {
  const db = createAdminClient();
  const email = client.email.trim().toLowerCase();
  const { data: customer } = await db.from("customers").select("auth_user_id").eq("id", client.customerId).maybeSingle();
  const site = siteUrl();
  const first = escapeHtml(client.contact.name.trim().split(/\s+/)[0] ?? "");
  const business = escapeHtml(client.business.name);
  const btn = (href: string, label: string) =>
    `<p style="margin:24px 0"><a href="${href}" style="background:#387b4d;color:#fff;padding:12px 22px;border-radius:999px;text-decoration:none">${label}</a></p>`;

  let sent: boolean;
  if (customer?.auth_user_id) {
    sent = await sendEmail({
      to: email,
      subject: `Tu cuenta de cafetería está lista · Kaffa Love`,
      html: emailLayout(
        "Tu cuenta de cafetería está lista",
        `<p>Hola ${first}, gracias por el pedido de ${business}.</p>
<p>Desde ahora, al entrar a la página de cafeterías con tu cuenta, el formulario aparece con tus datos de facturación y tu último pedido ya cargados: solo ajustas los kilos y lo envías.</p>
${btn(`${site}/cuenta?next=/cafeterias`, "Ir a mi cuenta")}`,
      ),
    });
  } else {
    await db.auth.admin.createUser({ email, email_confirm: true }).catch(() => null);
    const { data, error } = await db.auth.admin.generateLink({ type: "recovery", email });
    if (error || !data.properties?.hashed_token) throw new Error("No se pudo generar el enlace de acceso.");
    const link = `${site}/cuenta/nueva-clave?token_hash=${encodeURIComponent(data.properties.hashed_token)}&next=/cafeterias`;
    const domain = site.replace(/^https?:\/\//, "");
    sent = await sendEmail({
      to: email,
      subject: `Activa tu cuenta de cafetería · Kaffa Love`,
      html: emailLayout(
        "Activa tu cuenta de cafetería",
        `<p>Hola ${first}, gracias por el pedido de ${business}.</p>
<p>Para tus próximos pedidos creamos una cuenta con este correo. Crea tu contraseña y, cada vez que entres a la página de cafeterías, el formulario aparecerá con tus datos de facturación y tu último pedido ya cargados.</p>
${btn(link, "Crear contraseña")}
<p style="color:#8b7c70;font-size:13px">Si el botón ya no funciona, pide un enlace nuevo en <a href="${site}/cuenta/recuperar" style="color:#8b7c70">${domain}/cuenta/recuperar</a> con este mismo correo.</p>`,
      ),
    });
  }
  if (sent) await markAccessSent(client.customerId);
  return sent;
}

/** Una cafetería aprobada envió un pedido nuevo: se guardan sus datos y cafés actuales (sigue aprobada) */
export async function refreshB2bClient(customerId: string, r: Pick<B2bRequest, "business" | "contact" | "delivery" | "deliveryAddress" | "pickupId" | "lines">) {
  const all = await getB2bClients();
  const c = all.find((x) => x.customerId === customerId);
  if (!c) return;
  c.business = r.business;
  c.contact = { name: r.contact.name, phone: r.contact.phone };
  c.delivery = r.delivery;
  c.deliveryAddress = r.deliveryAddress;
  c.pickupId = r.pickupId;
  c.lastLines = r.lines.map(({ productId, kg, grind }) => ({ productId, kg, grind }));
  await writeConfigJson(FILE, all);
}
