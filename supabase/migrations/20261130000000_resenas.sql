-- Reseñas de productos (solo de quienes compraron).
-- El cliente opina desde el enlace firmado del correo «¿Cómo estuvo tu café?»; la reseña queda
-- «pendiente» hasta que el equipo la publica o la rechaza en Admin → Reseñas.
-- Solo la usa el servidor (clave secreta): RLS activo y sin políticas = nadie más puede leerla.

create table if not exists public.product_reviews (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  rating smallint not null check (rating between 1 and 5),
  comment text check (comment is null or char_length(comment) <= 1000),
  display_name text not null check (char_length(display_name) between 1 and 40),
  status text not null default 'pendiente' check (status in ('pendiente', 'publicada', 'rechazada')),
  reply text check (reply is null or char_length(reply) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  moderated_at timestamptz,
  moderated_by text,
  unique (order_id, product_id)
);

create index if not exists product_reviews_product_status_idx on public.product_reviews (product_id, status);
create index if not exists product_reviews_status_created_idx on public.product_reviews (status, created_at desc);

alter table public.product_reviews enable row level security;
