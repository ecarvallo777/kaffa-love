const TZ = "America/Santiago";

const dateTime = new Intl.DateTimeFormat("es-CL", {
  timeZone: TZ,
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const dateOnly = new Intl.DateTimeFormat("es-CL", { timeZone: TZ, day: "2-digit", month: "short", year: "numeric" });

export const fmtDateTime = (d: string | Date | null | undefined) => (d ? dateTime.format(new Date(d)) : "—");
export const fmtDate = (d: string | Date | null | undefined) => (d ? dateOnly.format(new Date(d)) : "—");

/** Inicio del día de hoy en Chile, como ISO (UTC) */
export function startOfTodayChile(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  // Medianoche local: se calcula el desfase real de esa fecha
  const guess = new Date(`${parts}T00:00:00Z`);
  const offsetMin = tzOffsetMinutes(guess);
  return new Date(guess.getTime() - offsetMin * 60_000).toISOString();
}

/** Inicio del mes en curso en Chile, como ISO (UTC) */
export function startOfMonthChile(now = new Date()) {
  const day = Number(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, day: "numeric" }).format(now));
  // Mediodía de hoy menos (día − 1) días cae siempre en el día 1, aunque cambie la hora oficial
  const noonToday = new Date(startOfTodayChile(now)).getTime() + 12 * 3600_000;
  return startOfTodayChile(new Date(noonToday - (day - 1) * 86400_000));
}

/** Fecha y hora escrita en hora de Chile ("AAAA-MM-DDTHH:MM", como la da un input datetime-local) → ISO (UTC) */
export function chileLocalToIso(local: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  const guess = new Date(`${local}:00Z`);
  if (Number.isNaN(guess.getTime())) return null;
  return new Date(guess.getTime() - tzOffsetMinutes(guess) * 60_000).toISOString();
}

/** ISO (UTC) → "AAAA-MM-DDTHH:MM" en hora de Chile, para un input datetime-local */
export function isoToChileLocal(iso: string | Date) {
  const d = new Date(iso);
  return new Date(d.getTime() + tzOffsetMinutes(d) * 60_000).toISOString().slice(0, 16);
}

function tzOffsetMinutes(d: Date) {
  const local = new Date(d.toLocaleString("en-US", { timeZone: TZ }));
  const utc = new Date(d.toLocaleString("en-US", { timeZone: "UTC" }));
  return (local.getTime() - utc.getTime()) / 60_000;
}

export const ORDER_STATUS: Record<string, { label: string; tone: "ok" | "wait" | "bad" | "info" }> = {
  pendiente_pago: { label: "Pendiente de pago", tone: "wait" },
  pagado: { label: "Pagado", tone: "info" },
  en_preparacion: { label: "En preparación", tone: "info" },
  despachado: { label: "Despachado", tone: "ok" },
  listo_retiro: { label: "Listo para retiro", tone: "ok" },
  entregado: { label: "Entregado", tone: "ok" },
  rechazado: { label: "Rechazado", tone: "bad" },
  expirado: { label: "Expirado", tone: "bad" },
  cancelado: { label: "Cancelado", tone: "bad" },
};

export const EVENT_LABELS: Record<string, string> = {
  pedido_creado: "Pedido creado",
  fuente_corregida: "Canal de llegada corregido",
  regalo: "Marcado como regalo",
  pago_iniciado: "Cliente fue a pagar",
  pago_confirmado: "Pago confirmado",
  pago_rechazado: "Pago rechazado",
  aviso_tienda: "Aviso de pedido enviado a la tienda",
  aviso_tienda_fallido: "No se pudo enviar el aviso a la tienda",
  pago_tardio: "Pago llegó después de vencer la reserva",
  pago_duplicado: "Posible pago duplicado",
  pago_monto_distinto: "Monto pagado distinto al pedido",
  pago_reembolsado: "Pago reembolsado o contracargo",
  respaldo_descargado: "Respaldo guardado en Google Drive",
  marketing_generado: "Plan de marketing semanal listo",
  guia_publicada: "Guía publicada",
  guia_actualizada: "Guía actualizada",
  gasto_mp_clasificado: "Gasto de Mercado Pago clasificado",
  precio_estudiado: "Precio estudiado frente al mercado",
  gasto_clasificado: "Gasto clasificado",
  instagram_conectado: "Instagram conectado para publicar",
  instagram_programado: "Publicación de Instagram programada",
  instagram_publicado: "Publicado en Instagram",
  instagram_error: "Error al publicar en Instagram",
  bienvenida_enviada: "Bienvenida enviada (cliente de PrestaShop)",
  bienvenida_control: "Copia de control de la bienvenida",
  pago_actualizado: "Estado de pago actualizado",
  pedido_expirado: "Reserva vencida, stock liberado",
  estado_cambiado: "Cambio de estado",
  pedido_cancelado: "Pedido cancelado",
  venta_feria: "Venta en feria",
  jornada_abierta: "Jornada abierta",
  jornada_cerrada: "Jornada cerrada",
  stock_ajustado: "Stock ajustado",
  compra_cargada: "Compra cargada",
  factura_leida: "Factura de compra leída",
  compra_registrada: "Compra registrada desde factura",
  compra_gasto: "Factura registrada como gasto",
  molienda_cambiada: "Molienda cambiada",
  seguimiento_etiqueta: "Seguimiento leído de la etiqueta de Blue Express",
  carga_masiva_bx: "Carga masiva de Blue Express descargada",
  pedido_b2b: "Pedido de cafetería recibido",
  pedido_b2b_estado: "Pedido de cafetería: cambio de estado",
  asistente_pregunta: "Pregunta al Asistente",
  tarea_creada: "Tarea agregada",
  tarea_editada: "Tarea editada",
  tarea_lista: "Tarea lista",
  tarea_eliminada: "Tarea eliminada",
  b2b_configurado: "Precios para cafeterías actualizados",
  b2b_acceso_enviado: "Acceso de cafetería enviado",
  producto_creado: "Producto creado",
  producto_editado: "Producto editado",
  receta_creada: "Receta creada",
  receta_editada: "Receta editada",
  receta_eliminada: "Receta eliminada",
  cuenta_creada: "Cuenta de cliente creada",
  cliente_creado: "Cliente creado desde el admin",
  carrito_preparado: "Carrito armado desde el admin",
  carrito_enviado: "Carrito enviado al cliente para pagar",
  acceso_carrito: "Cliente entró con el enlace de su carrito",
  baja_novedades: "Se dio de baja de novedades",
  checkout_salida: "Se fue del pago sin pagar",
  checkout_error: "Error del formulario de pago",
};

/** Fecha ISO de hace n días */
export const daysAgoIso = (n: number) => new Date(Date.now() - n * 86400_000).toISOString();

/** Fecha de hace n horas */
export const hoursAgo = (n: number) => new Date(Date.now() - n * 3600_000);
