create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  first_name text not null default '' check (char_length(first_name) <= 80),
  last_name text not null default '' check (char_length(last_name) <= 80),
  phone_e164 text check (
    phone_e164 is null or phone_e164 ~ '^\+[1-9][0-9]{7,14}$'
  ),
  phone_verified_at timestamptz,
  marketing_consent boolean not null default false,
  terms_accepted_at timestamptz,
  terms_version text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "Customers can read their own profile"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = id);

create policy "Customers can update their own profile"
  on public.profiles for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (first_name, last_name, phone_e164, marketing_consent)
  on public.profiles to authenticated;

create function public.handle_new_customer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  metadata jsonb := new.raw_user_meta_data;
  accepted_terms boolean := metadata ->> 'terms_accepted' = 'true';
begin
  insert into public.profiles (
    id,
    first_name,
    last_name,
    phone_e164,
    marketing_consent,
    terms_accepted_at,
    terms_version
  )
  values (
    new.id,
    coalesce(
      nullif(left(trim(metadata ->> 'first_name'), 80), ''),
      nullif(left(trim(metadata ->> 'given_name'), 80), ''),
      ''
    ),
    coalesce(
      nullif(left(trim(metadata ->> 'last_name'), 80), ''),
      nullif(left(trim(metadata ->> 'family_name'), 80), ''),
      ''
    ),
    nullif(metadata ->> 'phone_e164', ''),
    metadata ->> 'marketing_consent' = 'true',
    case when accepted_terms then now() else null end,
    case when accepted_terms then 'verisure-terms-v1' else null end
  );
  return new;
end;
$$;

revoke all on function public.handle_new_customer() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_customer();

create function public.set_profile_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.phone_e164 is distinct from old.phone_e164
    and new.phone_verified_at is not distinct from old.phone_verified_at then
    new.phone_verified_at := null;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger on_profile_updated
  before update on public.profiles
  for each row execute function public.set_profile_updated_at();

create function public.sync_verified_phone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles
  set phone_e164 = nullif(new.phone, ''),
      phone_verified_at = new.phone_confirmed_at
  where id = new.id;
  return new;
end;
$$;

revoke all on function public.sync_verified_phone() from public, anon, authenticated;

create trigger on_auth_phone_verified
  after update of phone, phone_confirmed_at on auth.users
  for each row execute function public.sync_verified_phone();

create function public.accept_customer_terms(p_marketing_consent boolean default false)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  update public.profiles
  set terms_accepted_at = coalesce(terms_accepted_at, now()),
      terms_version = coalesce(terms_version, 'verisure-terms-v1'),
      marketing_consent = p_marketing_consent
  where id = auth.uid();

  if not found then
    raise exception 'Customer profile not found';
  end if;
end;
$$;

revoke all on function public.accept_customer_terms(boolean) from public, anon;
grant execute on function public.accept_customer_terms(boolean) to authenticated;
