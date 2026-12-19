-- Asistente del admin: consultas de SOLO LECTURA hechas por Claude.
--
-- Qué crea:
--   1. El esquema "asistente" con vistas de las tablas del negocio SIN datos de contacto:
--      ni correos, ni teléfonos, ni calle/número de direcciones (solo comuna y región).
--   2. El rol "asistente_lectura" (no puede iniciar sesión) que solo puede leer esas vistas.
--   3. La función public.asistente_consulta(consulta, max_filas): ejecuta UNA consulta SELECT
--      como ese rol, en una transacción de solo lectura, con 8 segundos de tope y máximo 1000
--      filas. Solo la puede llamar el servidor de la tienda (service_role).
--
-- Aunque Claude escriba mal una consulta, no puede modificar ni borrar nada: el rol no tiene
-- permisos de escritura y la transacción es de solo lectura.
--
-- Se ejecuta una vez en Supabase → SQL Editor. Se puede volver a ejecutar sin problemas.

begin;

-- 1. Rol de solo lectura --------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'asistente_lectura') then
    create role asistente_lectura nologin noinherit;
  end if;
end $$;

-- 2. Vistas sin datos de contacto ------------------------------------------------------------
create schema if not exists asistente;
comment on schema asistente is 'Vistas de solo lectura para el Asistente del admin (sin datos de contacto de clientes)';

create or replace view asistente.categories as
  select id, name, slug, parent_id, sort_order, active from public.categories;

create or replace view asistente.products as
  select id, sku, name, slug, type, category_id, origin, process, variety, tasting_notes,
         farm, region, altitude, drying, harvest, sca_score,
         price_clp, track_stock, stock, low_stock_threshold, weight_g,
         visible_online, active, created_at, updated_at
  from public.products;

create or replace view asistente.bundle_items as
  select bundle_id, product_id, quantity from public.bundle_items;

create or replace view asistente.product_costs as
  select product_id, cost_clp, updated_at from public.product_costs;

-- Clientes: nombre (el equipo lo ve igual en el admin), sin correo ni teléfono
create or replace view asistente.customers as
  select id, name, (auth_user_id is not null) as has_account,
         marketing_consent, marketing_consent_at, source, created_at
  from public.customers;

-- Direcciones: solo comuna y región
create or replace view asistente.addresses as
  select id, customer_id, commune, region, created_at from public.addresses;

create or replace view asistente.pickup_locations as
  select id, name, active from public.pickup_locations;

create or replace view asistente.fair_sessions as
  select id, name, location, opened_at, closed_at, point_total_clp, notes from public.fair_sessions;

-- Pedidos: comuna y región del despacho en vez de la dirección completa
create or replace view asistente.orders as
  select id, number, channel, status, customer_id, fair_session_id, delivery,
         shipping_address ->> 'commune' as commune,
         shipping_address ->> 'region'  as region,
         pickup_location_id, subtotal_clp, shipping_clp, total_clp,
         (mp_payment_id is not null) as paid_with_mercadopago,
         shipping_service, created_at, paid_at, updated_at
  from public.orders;

create or replace view asistente.order_items as
  select id, order_id, product_id, product_name, unit_price_clp, quantity, grind from public.order_items;

create or replace view asistente.stock_movements as
  select id, product_id, delta, reason, order_id, note, created_at from public.stock_movements;

-- Eventos: se quitan claves que podrían traer datos de contacto
create or replace view asistente.events as
  select id, type, entity, entity_id,
         data - array['email', 'correo', 'telefono', 'phone', 'rut', 'a'] as data,
         created_at
  from public.events;

create or replace view asistente.product_reviews as
  select id, product_id, order_id, customer_id, rating, comment, display_name, status, created_at
  from public.product_reviews;

revoke all on all tables in schema asistente from public, anon, authenticated;
grant usage on schema asistente to asistente_lectura;
grant select on all tables in schema asistente to asistente_lectura;

-- 3. Función que ejecuta la consulta ---------------------------------------------------------
create or replace function public.asistente_consulta(consulta text, max_filas integer default 200)
returns jsonb
language plpgsql
security definer
set search_path = asistente, pg_catalog
set statement_timeout = '8s'
as $$
declare
  q text := regexp_replace(btrim(coalesce(consulta, '')), ';\s*$', '');
  filas integer := least(greatest(coalesce(max_filas, 200), 1), 1000);
  resultado jsonb;
begin
  if q !~* '^(select|with)\s' then
    raise exception 'Solo se permiten consultas SELECT (o WITH … SELECT).';
  end if;
  if position(';' in q) > 0 then
    raise exception 'Una sola consulta, sin punto y coma.';
  end if;
  -- Todo lo que sigue en esta transacción es de solo lectura
  perform set_config('transaction_read_only', 'on', true);
  execute format('select coalesce(jsonb_agg(t), ''[]''::jsonb) from (select * from (%s) as consulta limit %s) as t', q, filas)
    into resultado;
  return resultado;
end;
$$;

comment on function public.asistente_consulta(text, integer) is
  'Asistente del admin: ejecuta una consulta SELECT sobre el esquema asistente, como asistente_lectura y en solo lectura';

-- La función corre con los permisos de asistente_lectura (no los de postgres).
-- Para cambiar el dueño, postgres debe poder actuar como ese rol y el rol necesita CREATE
-- en el esquema solo durante el cambio.
grant asistente_lectura to postgres;
grant create on schema public to asistente_lectura;
alter function public.asistente_consulta(text, integer) owner to asistente_lectura;
revoke create on schema public from asistente_lectura;

revoke all on function public.asistente_consulta(text, integer) from public, anon, authenticated;
grant execute on function public.asistente_consulta(text, integer) to service_role;

commit;

-- PostgREST debe ver la función nueva
notify pgrst, 'reload schema';

-- Prueba (opcional): debe mostrar la cantidad de pedidos
-- select public.asistente_consulta('select count(*) as pedidos from orders');
-- Y esta debe fallar con "Solo se permiten consultas SELECT":
-- select public.asistente_consulta('delete from orders');
