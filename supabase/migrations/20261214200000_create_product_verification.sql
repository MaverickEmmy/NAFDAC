create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table public.registered_products (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 160),
  manufacturer text not null check (char_length(trim(manufacturer)) between 1 and 160),
  product_image_url text check (
    product_image_url is null or product_image_url ~ '^https://'
  ),
  category text not null check (char_length(trim(category)) between 1 and 80),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.verification_codes (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.registered_products (id),
  code_hash bytea not null unique,
  batch_or_serial text check (
    batch_or_serial is null or char_length(batch_or_serial) <= 100
  ),
  is_flagged boolean not null default false,
  verification_count bigint not null default 0 check (verification_count >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  last_verified_at timestamptz
);

alter table public.registered_products enable row level security;
alter table public.verification_codes enable row level security;

revoke all on public.registered_products, public.verification_codes
  from public, anon, authenticated;
grant select, insert, update, delete
  on public.registered_products, public.verification_codes to service_role;

create function public.verify_product_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_code text := upper(btrim(coalesce(p_code, '')));
  registered_code public.verification_codes%rowtype;
  registered_product public.registered_products%rowtype;
  checked_at timestamptz := now();
  response_status text;
begin
  if normalized_code !~ '^[A-Z0-9][A-Z0-9-]{5,79}$' then
    return jsonb_build_object(
      'status', 'UNRECOGNISED',
      'product', null,
      'verified_at', checked_at
    );
  end if;

  select code_row, product_row
  into registered_code, registered_product
  from public.verification_codes as code_row
  join public.registered_products as product_row
    on product_row.id = code_row.product_id
  where code_row.code_hash = extensions.digest(
      convert_to(normalized_code, 'UTF8'),
      'sha256'
    )
    and code_row.is_active
    and product_row.is_active
  for update of code_row;

  if not found then
    return jsonb_build_object(
      'status', 'UNRECOGNISED',
      'product', null,
      'verified_at', checked_at
    );
  end if;

  response_status := case
    when registered_code.is_flagged or registered_code.verification_count > 0 then 'SUSPICIOUS'
    else 'AUTHENTIC'
  end;

  update public.verification_codes
  set verification_count = verification_count + 1,
      last_verified_at = checked_at
  where id = registered_code.id;

  return jsonb_build_object(
    'status', response_status,
    'product', jsonb_build_object(
      'name', registered_product.name,
      'manufacturer', registered_product.manufacturer,
      'image_url', registered_product.product_image_url,
      'category', registered_product.category
    ),
    'batch_or_serial', registered_code.batch_or_serial,
    'verified_at', checked_at
  );
end;
$$;

revoke all on function public.verify_product_code(text)
  from public, anon, authenticated;
grant execute on function public.verify_product_code(text) to service_role;
