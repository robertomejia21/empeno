-- Datos del comprador en ventas y apartados (modal Vender / Apartar en /ventas).
-- Ejecutar una vez en Supabase → SQL Editor. Es seguro correrlo más de una vez.

-- VENTAS: quién compró, precio de lista, descuento y quién vendió.
alter table public.ventas
  add column if not exists comprador_nombre   text,
  add column if not exists comprador_telefono text,
  add column if not exists comprador_email    text,
  add column if not exists precio_lista       numeric,
  add column if not exists descuento          numeric not null default 0,
  add column if not exists vendedor           text,
  add column if not exists apartado_id        uuid references public.apartados(id);

-- APARTADOS: el comprador puede ser un cliente registrado o solo nombre + teléfono.
alter table public.apartados alter column cliente_id drop not null;
alter table public.apartados
  add column if not exists comprador_nombre   text,
  add column if not exists comprador_telefono text,
  add column if not exists comprador_email    text,
  add column if not exists precio_lista       numeric,
  add column if not exists descuento          numeric not null default 0,
  add column if not exists metodo_pago        text,
  add column if not exists fecha_limite       date,
  add column if not exists vendedor           text;

-- Que PostgREST vea las columnas nuevas de inmediato.
notify pgrst, 'reload schema';
