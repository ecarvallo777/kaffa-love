# Puesta en producción: Kaffa Love · v2.0

Guía paso a paso. El orden es intencional: **primero se prueba todo en Vercel** (incluidos pagos de prueba con Mercado Pago), **después** se conecta `kaffalove.cl` para los clientes y **al final** se cancela Hostinger. Mientras tanto, la tienda PrestaShop y el correo siguen funcionando.

**Dónde queda cada cosa al terminar** (sin Hostinger):

| Función | Antes | Después | Costo |
| --- | --- | --- | --- |
| Dominio | NIC.cl | NIC.cl (sin cambios) | Renovación anual de NIC |
| DNS | Hostinger | **Vercel DNS** | Gratis |
| Tienda | PrestaShop en Hostinger | **Vercel** + Supabase | Gratis (planes Hobby / Free) |
| Recibir correo @kaffalove.cl | Hostinger | **ImprovMX** → reenvía a Gmail | Gratis |
| Enviar correo @kaffalove.cl | Hostinger | **Gmail "Enviar como"** vía SMTP de **Resend** | Gratis (hasta 3.000 correos/mes) |
| Correos de la tienda | — | **Resend** | Gratis (mismo límite) |

Marca cada casilla al completar el paso.

| Fase | Qué se logra | ¿Lo ven los clientes? |
| --- | --- | --- |
| 0. DNS en Vercel | kaffalove.cl y su correo vuelven a funcionar (PrestaShop), ya sin depender del DNS de Hostinger | Sí, la tienda antigua |
| 1. Vercel: ramas y variables | Una URL de pruebas y una de producción | No |
| 2. Acceso y datos del negocio | Administración con retiro, tarifas y contacto | No |
| 3. Pagos de prueba con Mercado Pago | Compras de punta a punta con dinero ficticio | No |
| 4. Correos y tareas automáticas | Correos de confirmación y liberación de reservas | No |
| 5. Ensayo general | Todo probado: tienda, feria, administración | No |
| 6. Lanzamiento con kaffalove.cl | La tienda nueva queda pública | **Sí** |
| 7. Después del lanzamiento | Migración de clientes, Google y limpieza | Sí |
| 8. Salir de Hostinger | Correo migrado, respaldo de PrestaShop y membresía cancelada | Sí |

---

## Fase 0 · DNS en Vercel ✅ (completada el 6 de noviembre de 2026)

El 6 de noviembre de 2026 se cambiaron los DNS de kaffalove.cl en NIC.cl a los de Vercel (`ns1.vercel-dns.com` / `ns2.vercel-dns.com`). Eso **se mantiene**: es el primer paso para salir de Hostinger. Pero como el dominio aún no está creado en Vercel, esos servidores no responden y **la web y el correo @kaffalove.cl están caídos**. Se arregla creando el dominio en Vercel y copiando allí los registros que hoy tiene Hostinger, para que todo siga igual mientras se prueba.

- [x] **0.1** Copia la lista de registros DNS actuales desde **Hostinger (hPanel) → Dominios → kaffalove.cl → DNS / Nameservers → Registros DNS**. Hostinger la conserva aunque ya no esté en uso. Interesan sobre todo: **A**, **CNAME**, **MX**, **TXT** (SPF y DMARC) y los registros de firma del correo (DKIM, suelen llamarse `hostingermail-a._domainkey`, `-b` y `-c`). Una captura de pantalla sirve.
- [x] **0.2** En Vercel, entra a la pestaña **Domains** de tu cuenta (no la del proyecto) y agrega `kaffalove.cl` **sin asignarlo al proyecto** todavía. Así Vercel responde por el dominio sin publicar la tienda nueva.
- [x] **0.3** En ese dominio, abre **DNS Records** y crea estos 13 registros (copiados de la zona de Hostinger el 6 de noviembre de 2026). En Vercel, el **Name** va **vacío** para el dominio principal (lo que Hostinger muestra como `@`), y los valores TXT van **sin comillas**:

  | # | Tipo | Name | Valor | Prioridad | Para qué |
  | --- | --- | --- | --- | --- | --- |
  | 1 | A | *(vacío)* | `147.93.14.12` | | Web PrestaShop |
  | 2 | AAAA | *(vacío)* | `2a02:4780:13:1945:0:270d:adde:2` | | Web PrestaShop (IPv6) |
  | 3 | CNAME | `www` | `kaffalove.cl` | | www |
  | 4 | A | `ftp` | `147.93.14.12` | | FTP de Hostinger |
  | 5 | MX | *(vacío)* | `mx1.hostinger.com` | 5 | Recibir correo |
  | 6 | MX | *(vacío)* | `mx2.hostinger.com` | 10 | Recibir correo |
  | 7 | TXT | *(vacío)* | `v=spf1 include:_spf.mail.hostinger.com ~all` | | Autoriza el envío de correo |
  | 8 | TXT | `_dmarc` | `v=DMARC1; p=none` | | Política de correo |
  | 9 | CNAME | `hostingermail-a._domainkey` | `hostingermail-a.dkim.mail.hostinger.com` | | Firma del correo |
  | 10 | CNAME | `hostingermail-b._domainkey` | `hostingermail-b.dkim.mail.hostinger.com` | | Firma del correo |
  | 11 | CNAME | `hostingermail-c._domainkey` | `hostingermail-c.dkim.mail.hostinger.com` | | Firma del correo |
  | 12 | CNAME | `autodiscover` | `autodiscover.mail.hostinger.com` | | Configuración automática del correo (Outlook) |
  | 13 | CNAME | `autoconfig` | `autoconfig.mail.hostinger.com` | | Configuración automática del correo (Thunderbird, celular) |

  El TTL puede quedar en el valor que propone Vercel.

- [x] **0.4** Espera unos minutos y comprueba que `https://kaffalove.cl` muestre PrestaShop y que lleguen y salgan correos de tus casillas @kaffalove.cl.

> **Desde ahora el DNS se administra solo en Vercel.** No vuelvas a cambiar los DNS en NIC.cl, y no edites registros en Hostinger (ya no tienen efecto).

---

## Fase 1 · Vercel: ramas y variables ✅

Se usan dos ramas de git:

| Rama | Para qué | URL en Vercel |
| --- | --- | --- |
| `master` | Pruebas: aquí se trabaja y se prueba | `https://kaffa-love-git-master-kaffaloveroasters1111-7698.vercel.app` |
| `main` | Producción: lo que verán los clientes | `https://kaffa-love-kaffaloveroasters1111-7698.vercel.app` (y luego `kaffalove.cl`) |

- [x] **1.1** Crea la rama `main` en GitHub con lo mismo que tiene `master`:
  ```
  git push origin master:main
  ```
- [x] **1.2** En Vercel, entra a **Settings → Environments → Production → Branch Tracking** y elige `main`. Luego, en **Deployments**, promueve el último despliegue de `main` a producción (**⋯ → Promote to Production**).
- [x] **1.3** Revisa en **Settings → Deployment Protection** que **Vercel Authentication** esté desactivada. Si está activa, Mercado Pago no puede enviar sus avisos de pago.
- [x] **1.4** En **Settings → Environment Variables**, carga las variables. Cada una se marca para el entorno que corresponde: **Preview** es la rama `master` y **Production** es `main`.

  | Variable | Preview (pruebas) | Production | Sensitive |
  | --- | --- | --- | --- |
  | `NEXT_PUBLIC_SUPABASE_URL` | el de `.env.local` | igual | No |
  | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | el de `.env.local` | igual | No |
  | `SUPABASE_SECRET_KEY` | el de `.env.local` | igual | Sí |
  | `NEXT_PUBLIC_SITE_URL` | `https://kaffa-love-git-master-kaffaloveroasters1111-7698.vercel.app` | `https://kaffa-love-kaffaloveroasters1111-7698.vercel.app` (en la fase 6 pasa a `https://kaffalove.cl`) | No |
  | `MP_ACCESS_TOKEN` | credencial **de prueba** (fase 3) | credencial **de producción** (fase 6) | Sí |
  | `MP_WEBHOOK_SECRET` | clave de webhooks en modo **prueba** (fase 3) | clave en modo **productivo** (fase 6) | Sí |
  | `CRON_SECRET` | uno al azar | otro al azar | Sí |
  | `BACKUP_SECRET` | — | uno al azar (7.4) | No |
  | `RESEND_API_KEY`, `EMAIL_FROM` | fase 4 | fase 4 | Sí / No |
  | `AGENT_API_KEY` | opcional | opcional | Sí |

  Para generar un valor al azar: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. **Nunca** definas `ALLOW_SIMULATED_PAYMENTS` en Vercel.
- [x] **1.5** Haz **Redeploy** de ambas ramas (las variables solo se aplican en despliegues nuevos). Comprueba que las dos URLs carguen la tienda.

> Las dos ramas usan **la misma base de datos de Supabase**. Las compras de prueba descuentan stock real y consumen números de pedido. Al terminar las pruebas se limpia todo (fase 7).

---

## Fase 2 · Acceso y datos del negocio

- [x] **2.1** Crea tu usuario administrador (desde la carpeta del proyecto en tu computador):
  ```
  node scripts/crear-usuario.mjs crewxart@gmail.com "Esteban Carvallo" admin
  ```
  La contraseña queda en `.credenciales-crewxart@gmail.com.txt` (git lo ignora). Ingresa en `<URL de pruebas>/ingresar`, cambia la contraseña en **Equipo** y borra ese archivo.
- [x] **2.2** **Lugares de retiro**: dirección y horario reales (hoy dice "Por definir").
- [x] **2.3** **Despacho y tienda**: correo, WhatsApp, Instagram y despacho gratis desde $50.000. Tarifas cargadas el 9 de noviembre de 2026 desde el [tarifario pyme de Blue Express](https://cdn.blue.cl/cms/2/media/tarifario_pyme_41b030f383.pdf) (entrega a domicilio desde Santiago, IVA incluido). **XS** (hasta 0,5 kg) se cobra en pedidos de solo café con 1 bolsa de 250 g; **S** (hasta 3 kg) en todo lo demás:

  | Zona | Regiones | XS | S |
  | --- | --- | --- | --- |
  | Santiago | Metropolitana | $3.100 | $4.200 |
  | Centro | Atacama a Los Lagos | $4.300 | $5.600 |
  | Extremo | Arica, Tarapacá, Antofagasta, Aysén y Magallanes | $5.200 | $9.500 |

  Según el mapa del tarifario, **Chiloé es Centro** y la **provincia de Palena** (Chaitén, Futaleufú, Hualaihué y Palena) es **Extremo**: esas cuatro comunas tienen tarifa propia en **Configuración → Comunas con tarifa propia**. Si Blue Express cambia sus precios, se editan en **Configuración → Tarifas de despacho**.
- [x] **2.3b** Pregunta a Blue Express (WhatsApp +56 9 8953 7233) **qué comunas de la Región Metropolitana no están en la zona Santiago**: el tarifario dice que «la zona naranja no incluye todas las comunas de la R.M.», sin listarlas. Agrégalas en **Comunas con tarifa propia** con la tarifa que te indiquen (probablemente la de Centro: XS $4.300, S $5.600).
- [x] **2.4** **Productos**: fichas de los 3 cafés completas y con recetas ✅; fotos de los 3 cafés ✅ (14 de noviembre de 2026). Falta:
  - Foto de la Promo V60 + Filtros + Tetera ✅. La Promo Cafetera + Tetera queda pausada (la desactivas tú en **Productos**); si vuelve, necesita foto. (Descripción de La Secreta y tildes de las fichas ✅)
  - *(Pendiente menor, no bloquea el lanzamiento)* **La Betania:** la foto muestra la etiqueta de un lote anterior (Lavado, 85,5, Nov 25), distinta de la ficha, que es la correcta. Cuando haya bolsa con la etiqueta nueva, saca otra foto igual y se reemplaza.
- [x] **2.6** **Costos y comisiones**: ingresa el costo unitario neto de cada producto (**Productos**) y las comisiones de Mercado Pago **sin IVA** para feria y tienda (**Configuración → Impuestos y comisiones**). Tienda online: **3,19 %** ✅. Point en feria: **2,44 %** ✅ (14 de noviembre de 2026; tarifas de la cuenta: crédito 2,69 % y débito o prepago 2,19 %, al instante; se usa el promedio suponiendo mitad y mitad). Sin esto, la utilidad de **Ferias** y **Reportes** sale más alta de lo real.

  Tarifas de Point publicadas por Mercado Pago Chile (consultadas el 14 de noviembre de 2026; se publican «+ IVA», así que ya son sin IVA y se ingresan tal cual). Depende del modelo de la máquina:
  - **Point Smart 2, modelo Variable:** débito **1,69 %**, crédito **2,49 %**.
  - **Point Smart 2, modelo Variable + Fijo:** débito 0,94 % y crédito 1,94 %, más **$79** por venta (la configuración solo admite un porcentaje: con ventas de feria de unos $5.000, esos $79 suman cerca de 1,6 puntos).
  - **Point Mini:** **2,95 %** con el dinero al instante, o 2,79 % si se recibe en 10 días.

  Como hay un solo porcentaje para la feria, usa uno ponderado según cómo te pagan. Confirma tu tarifa real en tu cuenta de Mercado Pago (en el detalle de una venta con Point aparece la comisión cobrada), porque puede bajar con la facturación.
- [x] **2.6b** **Facturas de compra automáticas** (**Admin → Compras**): las facturas que subas a una carpeta de Google Drive (PDF o foto) se leen solas con Claude. En Compras revisas cada una y, al confirmar, se actualiza el costo neto (promedio ponderado con lo que ya hay en bodega), entra el stock como *compra* y se crean los productos nuevos (ocultos hasta que les pongas foto). El sistema recuerda cómo relacionaste cada línea, así que las facturas siguientes del mismo proveedor salen ya relacionadas. Para conectarlo:
  1. **Claude:** en [console.anthropic.com](https://console.anthropic.com) crea una clave en *API Keys* y carga saldo (cada factura cuesta unos pocos pesos). Guárdala como `ANTHROPIC_API_KEY`.
  2. **Google:** en [console.cloud.google.com](https://console.cloud.google.com) crea un proyecto, activa la **Google Drive API**, crea una **cuenta de servicio** y en su pestaña *Claves* crea una clave **JSON**. Pega el contenido completo del archivo en `GOOGLE_SERVICE_ACCOUNT_JSON`.
  3. **Carpeta:** crea en tu Drive la carpeta de facturas, compártela como **Lector** con el correo de la cuenta de servicio (`client_email` del JSON) y pon el enlace de la carpeta en `DRIVE_FACTURAS_FOLDER`.
  4. Agrega las tres variables en Vercel (Production y Preview) y vuelve a desplegar. La carpeta se revisa con la tarea de cada 5 minutos (una factura por pasada) o al instante con **Revisar Drive ahora**.
- [ ] **2.6c** **SII: Registro de Compras y Ventas y F29** (**Admin → Compras**, desde el 7-12-2026). Con el certificado digital, el sitio lee cada día el RCV del SII (solo lectura: no envía, acepta ni firma nada), cruza las facturas del mes con las de Compras y arma el borrador del F29 (IVA débito, crédito, remanente y PPM). El estado del F29 (pendiente, por vencer, vencido o presentado) se ve en Compras y en el inicio del admin. Para conectarlo:
  1. **Certificado en formato moderno.** Windows exporta el `.pfx` con cifrado antiguo, que Node no lee. Se convierte una vez con OpenSSL (Git Bash), sin escribir la clave en disco:
     `openssl pkcs12 -in sii.pfx -nodes -legacy -passin env:SII_CERT_PASSWORD | openssl pkcs12 -export -out sii-moderno.pfx -passout env:SII_CERT_PASSWORD`
     y luego `base64 -w0 sii-moderno.pfx > sii-moderno-base64.txt`. Hecho el 7-12-2026 en `C:\certificados\` (fuera del proyecto; nunca en el repositorio ni en Drive compartido).
  2. **Vercel → Settings → Environment Variables**, solo **Production** y marcadas como **Sensitive**: `SII_CERT_BASE64` (el contenido de `sii-moderno-base64.txt`), `SII_CERT_PASSWORD` y `SII_RUT_EMPRESA` (RUT de la empresa con guion). En local, `.env.local` usa `SII_CERT_PATH=C:/certificados/sii-moderno.pfx` en vez del base64.
  3. Vuelve a desplegar y prueba con **Actualizar desde el SII**. La lectura usa los servicios internos de la página del RCV (no hay API oficial): si el SII los cambia, Compras muestra el error.
  4. Cuando renueves el certificado, repite los pasos 1 y 2. Para dejar de usarlo, borra las variables en Vercel.
- [x] **2.5** **Equipo**: agrega a quienes atenderán la feria con el rol *Operador de feria*.
- [x] **2.7** *(detalle en `docs/VENTAS-Y-AGENTES.md`, «Capa cero»)* **Para atraer clientes desde el primer día**:
  - ✅ **QR en las bolsas de café** (14 de noviembre de 2026): es un QR dinámico de QRKit (`https://qrkit.co/lL_ioM`) que abre una página con tres enlaces: Instagram, el sitio (`https://Kaffalove.cl`, que tras el lanzamiento muestra la tienda nueva) y «Recetas» (`kaffalove.cl/blog/recetas-c7.html`, del blog de PrestaShop, que ya redirige a **Café de Especialidad**). Nada se rompe con el cambio de dominio. **Hecho el 17-11-2026:** en QRKit, agrega la etiqueta a los dos enlaces del sitio: `https://kaffalove.cl/?utm_source=feria&utm_medium=qr` y `https://kaffalove.cl/categoria/cafe-de-especialidad?utm_source=feria&utm_medium=qr`. Con ella, quien escanea ve el 10 % de bienvenida y sus compras aparecen como «feria» en **Reportes**. No hace falta reimprimir las bolsas.
  - ✅ [Perfil de empresa en Google](https://business.google.com) creado (14 de noviembre de 2026). Su enlace de reseñas (`https://g.page/r/Cf-Uy3Uhs8GFECE/review`) está en **Configuración → Pedido de reseña**, así que el correo automático de reseñas ya se envía. Merchant Center (Google Shopping) se conecta después del lanzamiento, cuando kaffalove.cl muestre la tienda nueva.
  - Encarga tarjetas con un código QR a `https://kaffalove.cl/?utm_source=feria&utm_medium=qr` para el stand y las bolsas. Quien lo escanea ve el aviso de **10 % en su primera compra online**, que el pago descuenta solo. Las ventas que lleguen por ahí se ven en **Reportes → De dónde llegan los clientes**. Para Instagram usa `?utm_source=instagram` en el enlace de la bio.
  - ✅ *(17-11-2026: hecho, con `?utm_source=instagram`)* Deja preparado el cambio de la bio de Instagram a kaffalove.cl, para hacerlo el día del lanzamiento.

---

## Fase 3 · Pagos de prueba con Mercado Pago ✅

Todo en la URL de **pruebas** (rama `master`), con dinero ficticio.

- [x] **3.1** En [Mercado Pago Developers](https://www.mercadopago.cl/developers/panel/app), crea una aplicación de tipo **Checkout Pro** con la cuenta de Kaffa Love.
- [x] **3.2** En **Credenciales de prueba**, copia el **Access Token** en `MP_ACCESS_TOKEN` del entorno **Preview** de Vercel.
- [x] **3.3** En **Webhooks → Modo de prueba**, configura:
  - URL: `https://kaffa-love-git-master-kaffaloveroasters1111-7698.vercel.app/api/webhooks/mercadopago`
  - Evento: **Pagos**

  Copia la **clave secreta** que muestra en `MP_WEBHOOK_SECRET` (**Preview**).
- [x] **3.4** Haz **Redeploy** de la rama `master` (o un `git push origin master`).
- [x] **3.4b** En **Webhooks → Modo de prueba**, usa **Simular notificación** (evento Pagos). Debe responder **200**. Si responde **401**, la clave de `MP_WEBHOOK_SECRET` (Preview) no coincide con la del panel.
- [x] **3.5** En **Cuentas de prueba**, crea un usuario **comprador**. Para pagar en el checkout de prueba debes iniciar sesión con ese usuario y usar las [tarjetas de prueba](https://www.mercadopago.cl/developers/es/docs/checkout-pro/additional-content/your-integrations/test/cards).
- [x] **3.6** Prueba estos casos y revisa cada pedido en la administración:

  > Resultado del 6 de noviembre de 2026: en **modo de prueba**, Mercado Pago **no envía avisos** de los pagos (la simulación del panel sí llega con 200). Los pagos se confirman al volver a la tienda o, si se cierra la ventana, con la **conciliación** (busca pagos aprobados en la API de Mercado Pago), que corre en la tarea de la fase 4.3, al abrir la administración y al abrir la página del pedido. Con credenciales reales (fase 6) los avisos llegan normalmente.

  - [x] Pago **aprobado** con retiro: el pedido pasa a **Pagado** y aparece en el Resumen.
  - [x] Pago **aprobado** con despacho: el costo de envío corresponde a la región.
  - [x] Pago **rechazado** (tarjeta de prueba con nombre de titular `OTHE`): el pedido sigue pendiente y se puede reintentar.
  - [x] Pagar y **cerrar la ventana** sin volver a la tienda: el pedido igual debe quedar **Pagado** (eso confirma que el webhook funciona).
  - [x] Dejar un pago sin completar por más de 30 minutos: el pedido pasa a **Expirado** y el stock vuelve (requiere la fase 4.3 o abrir la administración).

---

## Fase 4 · Correos y tareas automáticas ✅

- [x] **4.1** Correos de la tienda (confirmación de pedido, despacho, retiro y recuperación de contraseña): crea una cuenta en [Resend](https://resend.com) y agrega el dominio `kaffalove.cl`. Resend te pedirá unos registros DNS (DKIM y un subdominio de envío como `send.kaffalove.cl`): agrégalos en **Vercel → Domains → kaffalove.cl → DNS Records**. No afectan el correo ni la web actuales. Esta misma cuenta se usará en la fase 8 para enviar correos desde Gmail.
- [x] **4.2** Cuando Resend marque el dominio como verificado, carga `RESEND_API_KEY` y `EMAIL_FROM` (por ejemplo `Kaffa Love <pedidos@kaffalove.cl>`) en Preview y Production, y haz **Redeploy**. Haz una compra de prueba y revisa que llegue el correo.
- [x] **4.3** **Importante.** Tarea cada 5 minutos que confirma pagos cuyo aviso no llegó y libera reservas vencidas. Vercel gratis solo la ejecuta una vez al día (ya configurado), así que usa [cron-job.org](https://cron-job.org), que es gratis:
  1. **Create cronjob** con la URL `https://kaffa-love-git-master-kaffaloveroasters1111-7698.vercel.app/api/cron/expirar-reservas` y frecuencia **cada 5 minutos**.
  2. En **Advanced → Headers**, agrega `Authorization` con el valor `Bearer <CRON_SECRET de Preview>`.
  3. Usa **Test run**: debe responder `{"ok":true,...}`.

  En la fase 6 se cambia a la URL y el secreto de producción.

---

## Fase 5 · Ensayo general

- [x] **5.1** Feria: con un usuario operador, abre una jornada, vende café (con molienda), preparados y una promoción, anula una venta y cierra con el total de Point.
- [x] **5.2** Administración: prepara, despacha (con número de seguimiento) y entrega un pedido. Cancela otro y revisa que el stock vuelva.
- [x] **5.3** ~~Carga una compra con la plantilla Excel (**Cargar compras**).~~ *Reemplazado (8 de noviembre de 2026) por **Inventario**: conteo de lo que hay en la bodega o registro de mercadería recibida.*
- [x] **5.4** Revisa la tienda desde tu celular: portada, ficha, carrito, checkout y página del pedido.
- [x] **5.5** Legal: un asesor revisa **términos** (incluye las condiciones del descuento de bienvenida del QR), **cambios y devoluciones** (plazo actual: 10 días) y **privacidad** (`src/app/(tienda)/legal/`).
- [x] **5.6** El contador confirma la configuración de boletas en Mercado Pago (online y Point).
- [x] **5.7** *(14 de noviembre de 2026: `master` pasado a `main`, 39 cambios)* Si cambiaste algo en el código, pásalo a producción: `git push origin master:main`. Si es la primera vez desde el 13 de noviembre de 2026, haz después la limpieza **6.0b** y **6.0c**.

---

## Fase 6 · Lanzamiento con kaffalove.cl

Hazlo en un horario de pocas ventas. Desde el paso 6.4, PrestaShop deja de verse en kaffalove.cl.

**Requisitos pendientes de la fase 2**

- [x] **6.0** Fichas de café completas (2.4), operadores de feria creados (2.5) y costos y comisiones ingresados (2.6).

**Limpieza al pasar `master` a `main`** (la primera vez que se haga `git push origin master:main` después del 13 de noviembre de 2026)

- [x] **6.0b** *(hecho el 14 de noviembre de 2026; 18 costos respaldados y verificados en la tabla antes de borrar)* Cuando el despliegue de `main` termine, abre en producción **Productos → cualquier producto** y confirma que muestra su costo. Desde ese momento producción lee los costos desde la tabla `product_costs`. Entonces borra el archivo `costos-productos.json` del bucket `config` en Supabase → **Storage**; ya no se actualiza desde el 13 de noviembre. No antes: el código anterior de `main` todavía lo lee.
- [x] **6.0c** *(verificado el 14 de noviembre de 2026)* En producción, abre **Compras**: no debe aparecer «Falta conectar» (las variables de la 2.6b ya están en **Production**).

**Credenciales reales**

- [x] **6.1** En Mercado Pago, copia el **Access Token de producción** en `MP_ACCESS_TOKEN` (**Production**).
- [x] **6.2** En **Webhooks → Modo productivo**, configura la URL `https://kaffalove.cl/api/webhooks/mercadopago` con el evento **Pagos**, y copia su clave en `MP_WEBHOOK_SECRET` (**Production**).
- [x] **6.3** Cambia `NEXT_PUBLIC_SITE_URL` (**Production**) a `https://kaffalove.cl` y haz **Redeploy** de `main`.

**Dominio**

- [x] **6.4** *(16 de noviembre de 2026: kaffalove.cl en Vercel; www redirige a kaffalove.cl; correo sigue en Hostinger)* En **Vercel → Domains → kaffalove.cl → DNS Records**, borra los registros **1, 2 y 3** de la fase 0 (el **A** y el **AAAA** del dominio principal, que apuntan a Hostinger, y el **CNAME** de `www`). **No toques** los de correo (MX, TXT, DKIM, autodiscover, autoconfig) ni los de Resend.
- [x] **6.5** En el proyecto, **Settings → Domains → Add**: agrega `kaffalove.cl` y `www.kaffalove.cl`. **Desmarca** «Redirect apex domains to www»: la tienda usa `https://kaffalove.cl` sin www, así que `www` debe redirigir a `kaffalove.cl`. Elige el entorno **Production**. Como el DNS ya está en Vercel, la conexión es automática.
- [x] **6.6** Espera a que ambos dominios aparezcan como **Valid Configuration**. El certificado https se emite solo, en minutos.
- [x] **6.7** Actualiza en cron-job.org la URL a `https://kaffalove.cl/api/cron/expirar-reservas` y el secreto al `CRON_SECRET` de **Production**. **Ojo (17-11-2026):** esto no se había hecho. cron-job.org seguía llamando a Preview y faltaba `CRON_SECRET` en Production; se corrigió ese día.

- [x] **6.7b** En Vercel, pestaña **Analytics → Enable** (Web Analytics, plan gratis). Mide visitas y páginas; el embudo de compra (vio producto → agregó al carrito → llegó al pago) se ve en **Reportes** sin hacer nada.
- [x] **6.7c** Revisa en **Configuración → Correos automáticos** que «Carrito abandonado», «Recompra» y «Pedido de reseña» estén como quieres. El de reseña necesita el **enlace para dejar la reseña** de tu perfil de Google (paso 2.7); sin él no se envía. Solo **Production** los envía (la base de datos es compartida y el sitio de pruebas mandaría enlaces que no son kaffalove.cl); para probarlos en otro entorno, define `AUTOMATION_EMAILS=on` en ese entorno. Van solo a clientes que aceptaron novedades e incluyen un enlace de baja.

**Verificación inmediata**

- [x] **6.8** *(16 de noviembre de 2026: pedido #104 de $8.300 pagado en producción; el reembolso llegó por el webhook como «Pago reembolsado»)* Compra real de bajo monto en `https://kaffalove.cl`: debe quedar **Pagado**. Devuélvela desde Mercado Pago.
- [x] **6.9** Prueba una URL antigua, por ejemplo `https://kaffalove.cl/10-cafe-especialidad`: debe llevar a la categoría nueva.

**Volver atrás si algo falla:** quita `kaffalove.cl` y `www` del proyecto (**Settings → Domains**) y vuelve a crear en **DNS Records** el registro A `147.93.14.12` y el CNAME `www → kaffalove.cl`. PrestaShop sigue en Hostinger hasta la fase 8.

---

## Fase 7 · Después del lanzamiento

- [x] **7.1** *(19-11-2026: no quedaban pedidos, clientes ni jornadas de prueba; se borraron los usuarios e2e y el plan de marketing de prueba. Para volver a correr las pruebas: `node scripts/crear-usuario.mjs`)* Borra los datos y usuarios de prueba (pedidos de prueba, jornadas `[PRUEBA]`): `node scripts/e2e/limpiar.mjs --usuarios`. Las compras hechas con Mercado Pago de prueba se cancelan desde **Pedidos** (el stock vuelve solo).
- [x] **7.2** Migra los clientes de PrestaShop y envíales la bienvenida: `scripts/prestashop/README.md`.
  - [x] Importación (2026-11-16): 23 personas (22 nuevas + 1 que ya tenía cuenta) y 24 direcciones. Ninguno con consentimiento de novedades: PrestaShop no guardó la fecha de suscripción (`0000-00-00`), así que no se puede demostrar.
  - [x] Correo de bienvenida enviado el 17-11-2026 a las 9:21 a los 22 clientes migrados sin cuenta (más la copia de control a la tienda). El envío programado se quitó del código.
- [x] **7.3** (2026-11-17: propiedad de tipo Dominio verificada, sitemap enviado con 29 páginas descubiertas; pendiente revisar los 404 las próximas semanas) En [Google Search Console](https://search.google.com/search-console), agrega `kaffalove.cl`, envía `https://kaffalove.cl/sitemap.xml` y revisa los errores 404 durante las semanas siguientes.
- [x] **7.4** *(17 de noviembre de 2026: primer respaldo en Drive, activador semanal los lunes 4:00)* **Respaldo semanal gratis en Google Drive** (detalle y cómo restaurar: `scripts/respaldo/README.md`). Supabase gratis no hace respaldos.
  1. En Vercel, agrega `BACKUP_SECRET` (**solo Production**, una clave al azar de al menos 24 caracteres) y despliega `main`.
  2. Con la cuenta de Google de la tienda, entra a [script.google.com](https://script.google.com) → **Nuevo proyecto**, llámalo «Respaldo Kaffa Love» y pega el contenido de `scripts/respaldo/apps-script.gs`.
  3. En **Configuración del proyecto** (engranaje) → **Propiedades del script**, agrega `BACKUP_SECRET` con el mismo valor.
  4. En el editor, elige la función **instalar** y presiona **Ejecutar**. Autoriza el acceso (Google advierte que la app no está verificada: **Configuración avanzada → Ir a Respaldo Kaffa Love**). Hace el primer respaldo y deja programado uno cada lunes a las 4:00.
  5. Revisa que en tu Drive aparezca la carpeta **Respaldos Kaffa Love** con `kaffa-love-AAAA-MM-DD.json.gz`, y que en **Admin → Resumen** no aparezca el aviso del respaldo.
- [x] **7.5** *(14 de noviembre de 2026)* Logo original de Kaffa Love Roasters 11:11 (versión horizontal, clara e ícono en `public/brand/` y `src/app/`) y acento verde del logo en `src/app/globals.css`.
- [ ] **7.6** Primer mes: la capa cero de `docs/VENTAS-Y-AGENTES.md`.
  - [x] *(18-11-2026: cuenta creada, empresa y sitio verificados, despacho y devoluciones configurados, fuente única con 20 productos; se borraron los de PrestaShop; solo fichas gratuitas)* **Google Shopping gratis:** en [Merchant Center](https://merchants.google.com) agrega kaffalove.cl, verifica el sitio y en *Productos → Fuentes* agrega el feed programado `https://kaffalove.cl/feed/productos.xml` (diario).
  - [x] *(18-11-2026: catálogo «Kaffa Love» creado con el feed diario, 20 productos, y dominio verificado en Meta. Las tiendas y el etiquetado de productos **no están disponibles en Chile**; el catálogo queda listo para anuncios de catálogo si algún día se pagan)* **Tienda de Instagram:** en el Administrador de ventas de Meta crea un catálogo con la fuente `https://kaffalove.cl/feed/productos.xml?canal=instagram`.
  - El feed ya está listo y se actualiza solo. **Solo incluye productos con foto** (Google y Meta rechazan los que no tienen), así que antes sube las fotos (paso 2.4).
  - **Reseñas:** el correo ya está listo. Pega el enlace de reseñas de tu perfil de Google en **Configuración → Correos automáticos**.
  - **Descuento de bienvenida del QR:** listo, 10 % en la primera compra online. Se cambia o se desactiva en **Configuración → Bienvenida del QR de feria**.
  - [x] *(18-11-2026: API activada y cuenta de servicio con acceso; el plan ya lee las búsquedas)* **Agente de marketing con búsquedas de Google:**
    1. En [console.cloud.google.com](https://console.cloud.google.com), en el proyecto de la cuenta de servicio de las facturas, ve a **APIs y servicios → Biblioteca** y activa **Google Search Console API**.
    2. En Search Console, en **Configuración → Usuarios y permisos → Agregar usuario**, agrega `facturas@kaffa-love.iam.gserviceaccount.com` con permiso **Restringido**.
    3. **Admin → Marketing** muestra si funciona («Búsquedas de Google: N búsquedas»).
  - [ ] **Publicar en Instagram desde Admin → Marketing** (programar publicaciones, carruseles de hasta 20 fotos o videos, reels e historias):
    1. En [developers.facebook.com](https://developers.facebook.com) → **Mis apps → Crear app**. Caso de uso: **«Administrar mensajes y contenido en Instagram»**. Nombre: `Kaffa Love Publicaciones`. Portfolio comercial: Kaffa Love.
    2. En **Roles de la app → Roles**, agrega el Instagram de la tienda como **Evaluador de Instagram** y acepta la invitación en instagram.com → Configuración → Permisos de apps y sitios web → Invitaciones de evaluador.
    3. En la app: **Casos de uso → Personalizar → API setup with Unified login** (Meta cambió el nombre en 2026; antes era «con inicio de sesión de Instagram»). En **Generar tokens de acceso**, presiona **Agregar cuenta**, inicia sesión con el Instagram de la tienda y acepta los permisos de publicar contenido. Presiona **Generar token** y cópialo.
    4. En **Admin → Marketing → Instagram**, pégalo y presiona **Conectar**. Si el token empieza con `EAA` (Facebook), pega también la **clave secreta** y el **ID de la app** (Configuración de la app → Básica): con ella la tienda lo cambia por uno de 60 días y lo renueva sola cada semana. Los tokens `IGAA` no la necesitan. No hace falta tocar Vercel. Se guarda en `config/clave-instagram.json` y no va al respaldo.
    5. La app puede quedar en modo desarrollo: publica solo en tu propia cuenta, sin revisión de Meta.
    - Límites de Instagram: fotos JPG (el admin las convierte y recorta solo), videos MP4 o MOV de hasta 50 MB (límite de Supabase gratis), historias sin sticker de enlace (eso solo desde la app).
    - Prueba local: `scripts/e2e/instagram.mjs` contra un Instagram simulado.

---

## Fase 8 · Salir de Hostinger

Deja pasar **2 a 4 semanas** desde el lanzamiento, por si hay que volver a PrestaShop.

**Correo: recibir en Gmail**

- [x] **8.1** *(17-11-2026)* Crea una cuenta gratuita en [ImprovMX](https://improvmx.com) con el dominio `kaffalove.cl`. Crea un alias *catch-all* (`*`) que reenvíe a `kaffaloveroasters11.11@gmail.com`: cubre `contacto@` (el correo de contacto de la tienda, en **Configuración**), las respuestas a `pedidos@` (remitente de la tienda) y cualquier otra dirección.
- [x] **8.2** ~~Respaldo de correos~~ Descartado (decisión 2026-11-17: no se guardan los correos antiguos de Hostinger). Era: **antes de cambiar nada**, respalda los correos antiguos de Hostinger. Por ejemplo, con [Thunderbird](https://www.thunderbird.net): conecta la casilla por IMAP y copia las carpetas a "Carpetas locales". Haz lo mismo con cada casilla.
- [x] **8.3** *(17-11-2026)* En **Vercel → Domains → kaffalove.cl → DNS Records**:
  - Borra los dos **MX** de Hostinger y crea `mx1.improvmx.com` (prioridad 10) y `mx2.improvmx.com` (prioridad 20).
  - Cambia el **TXT de SPF** a `v=spf1 include:spf.improvmx.com ~all`.
  - Borra los registros de correo de Hostinger: DKIM (`hostingermail-a/b/c._domainkey`), `autodiscover` y `autoconfig` (registros 9 a 13 de la fase 0). **No toques** los de Resend ni el `_dmarc`.
- [x] **8.4** *(17-11-2026: prueba recibida en Gmail)* Espera a que ImprovMX marque el dominio como activo y envíate un correo de prueba a `contacto@kaffalove.cl`: debe llegar a tu Gmail.

**Correo: enviar como @kaffalove.cl desde Gmail**

- [x] **8.5** *(17-11-2026)* En Resend, crea una **API key** solo para Gmail (*Sending access*).
- [x] **8.6** *(17-11-2026)* En Gmail, ve a **Configuración → Cuentas e importación → Enviar como → Añadir otra dirección**:
  - Nombre: `Kaffa Love`. Correo: `contacto@kaffalove.cl`. Desmarca "Tratar como un alias".
  - Servidor SMTP: `smtp.resend.com`, puerto `465`, conexión **SSL**.
  - Usuario: `resend`. Contraseña: la API key del paso 8.5.
  - Gmail envía un código de confirmación a `contacto@kaffalove.cl`, que te llega por ImprovMX. Ingrésalo.
- [x] **8.7** *(17-11-2026: SPF, DKIM y DMARC en PASS)* Envía un correo de prueba a otra cuenta y revisa que el remitente sea `contacto@kaffalove.cl` y que no caiga en spam.

**Cancelar**

- [x] **8.8** ~~Respalda PrestaShop~~ Descartado (decisión 2026-11-17): los clientes ya se migraron (7.2); no se guarda el historial de pedidos antiguos. Era: desde hPanel, descarga una copia de los archivos y de la base de datos (Respaldos). Guárdala por si necesitas consultar pedidos antiguos.
- [x] **8.9** *(17-11-2026: ningún registro apunta a Hostinger)* Borra el registro `ftp` (registro 4 de la fase 0) y cualquier otro que todavía apunte a Hostinger (`147.93.14.12`, `2a02:4780:…` o `*.hostinger.com`).
- [x] **8.10** *(17-11-2026: Hostinger cancelado; el dominio sigue en NIC.cl)* Cancela la membresía de Hostinger. Revisa antes que **el dominio no esté registrado en Hostinger** (está en NIC.cl, así que no debería verse afectado).

---

## Referencia

### Estado del MVP

| Área del PRD | Estado |
| --- | --- |
| Catálogo, fichas, molienda sin preselección, promociones | Listo |
| Carrito y checkout sin cuenta, retiro o despacho, reserva de stock de 30 minutos | Listo |
| Mercado Pago Checkout Pro (webhook verificado contra la API, modo binario) | Listo; credenciales en fases 3 y 6 |
| Despacho | Tarifas por región editables. **API de Blue Express pendiente** (sin credenciales ni documentación verificada). |
| Correos al cliente | Listo; Resend en fase 4 |
| Cuenta opcional después de pagar, historial, "volver a comprar" | Listo |
| Feria con cobro Point confirmado a mano | Listo; integración automática con Point pendiente (permitido por el PRD) |
| Administración completa | Listo |
| Páginas legales | Borrador; revisión en fase 5 |
| Migración PrestaShop: clientes, bienvenida, redirecciones 301 | Listo (`scripts/prestashop/`) |
| API de solo lectura para agentes, SEO | Listo |

### Operación diaria

- **Pagos que requieren atención** (llegaron tarde, duplicados o con monto distinto): aparecen en el Resumen. Revisa el pedido y, si corresponde, devuelve el dinero desde Mercado Pago.
- **Cancelar un pedido pagado** devuelve el stock, pero el dinero se devuelve en Mercado Pago.
- **Pasar cambios a producción**: se trabaja en `master`, se prueba en la URL de pruebas y luego `git push origin master:main`.

### Pruebas automáticas (en tu computador)

Con `npm run dev` corriendo y **sin** `MP_ACCESS_TOKEN` en `.env.local` (usa el pago simulado):

```bash
node scripts/crear-usuario.mjs e2e-admin@kaffalove.test "Admin de Prueba" admin
NEW_USER_PASSWORD=<la del archivo anterior> node scripts/crear-usuario.mjs e2e-operador@kaffalove.test "Operador de Prueba" operador
node scripts/e2e/compra.mjs           # compra online completa (agrega --mobile para celular)
node scripts/e2e/equipo.mjs           # login, permisos, feria y administración
node scripts/e2e/cuenta.mjs           # datos guardados en el checkout y carrito entre dispositivos
node scripts/e2e/recetas.mjs          # recetas en la administración, receta según molienda y temporizador
node scripts/e2e/utilidad.mjs         # costos, utilidad real de feria, reportes, inventario y Nosotros
node scripts/e2e/envio.mjs            # tarifas XS/S por región en el checkout y en el pedido
node scripts/e2e/ventas.mjs           # embudo anónimo, sugerencias del carrito, "retomar compra" y baja firmada
node scripts/e2e/canales.mjs          # canal de llegada (QR de feria) hasta la venta en Reportes
node scripts/e2e/feed.mjs             # feed de productos para Google Shopping e Instagram
node scripts/e2e/resenas.mjs          # enlace de reseñas en Configuración y tarea periódica
node scripts/e2e/bienvenida.mjs       # 10 % de bienvenida del QR: aviso, checkout, cobro y segunda compra sin descuento
node scripts/e2e/limpiar.mjs --usuarios
```

> No ejecutes `npm run build` con `npm run dev` encendido: ambos usan la carpeta `.next` y el servidor queda recargando en bucle. Si pasa, detenlo, borra `.next` y vuelve a iniciarlo.

### API para agentes

Cabecera `Authorization: Bearer <AGENT_API_KEY>`. Solo lectura, sin correos, teléfonos, nombres ni direcciones exactas.

| Ruta | Contenido |
| --- | --- |
| `GET /api/v1/productos` | Catálogo con stock y contenido de promociones |
| `GET /api/v1/ventas?desde=&hasta=&canal=online\|feria` | Pedidos y ventas de feria con productos y comuna/región |
| `GET /api/v1/eventos?desde=&hasta=&tipo=` | Historial de eventos (`pedido_expirado` = checkout abandonado) |
| `GET /api/v1/clientes` | Historial de compra por cliente (id anónimo y consentimiento) |
