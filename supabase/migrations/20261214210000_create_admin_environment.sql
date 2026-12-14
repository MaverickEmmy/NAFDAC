create table public.admin_roles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  granted_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.admin_roles enable row level security;
revoke all on public.admin_roles from public, anon, authenticated;

create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.admin_roles
    where user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(trim(name)) between 1 and 160),
  registration_number text unique check (
    registration_number is null or char_length(trim(registration_number)) <= 80
  ),
  description text not null default '' check (char_length(description) <= 4000),
  logo_url text check (logo_url is null or logo_url ~ '^https://'),
  website_url text check (website_url is null or website_url ~ '^https://'),
  contact_email text check (
    contact_email is null or contact_email ~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$'
  ),
  is_active boolean not null default true,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.registered_products
  add column company_id uuid references public.companies (id) on delete restrict,
  add column description text not null default '' check (char_length(description) <= 4000),
  add column registration_number text check (
    registration_number is null or char_length(trim(registration_number)) <= 80
  ),
  add column updated_at timestamptz not null default now(),
  add column created_by uuid references auth.users (id) on delete set null default auth.uid();

create table public.product_batches (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.registered_products (id) on delete restrict,
  batch_number text not null check (char_length(trim(batch_number)) between 1 and 100),
  serial_number text check (serial_number is null or char_length(trim(serial_number)) <= 100),
  is_active boolean not null default true,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product_id, batch_number)
);

alter table public.verification_codes
  add column batch_id uuid references public.product_batches (id) on delete restrict,
  add column created_by uuid references auth.users (id) on delete set null default auth.uid();

create table public.verification_records (
  id bigint generated always as identity primary key,
  verification_code_id uuid references public.verification_codes (id) on delete set null,
  product_id uuid references public.registered_products (id) on delete set null,
  customer_id uuid references auth.users (id) on delete set null,
  status text not null check (status in ('AUTHENTIC', 'SUSPICIOUS', 'UNRECOGNISED')),
  created_at timestamptz not null default now()
);

create index verification_records_customer_date_idx
  on public.verification_records (customer_id, created_at desc);
create index verification_records_status_date_idx
  on public.verification_records (status, created_at desc);
create index verification_records_product_idx
  on public.verification_records (product_id, created_at desc);
create index verification_codes_batch_idx
  on public.verification_codes (batch_id);
create index registered_products_company_idx
  on public.registered_products (company_id);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  company_id uuid references public.companies (id) on delete set null,
  title text not null check (char_length(trim(title)) between 1 and 160),
  body text not null check (char_length(trim(body)) between 1 and 8000),
  is_published boolean not null default false,
  published_at timestamptz,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (not is_published or published_at is not null)
);

create table public.customer_enquiries (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references auth.users (id) on delete cascade,
  subject text not null check (char_length(trim(subject)) between 1 and 180),
  message text not null check (char_length(trim(message)) between 1 and 8000),
  status text not null default 'OPEN' check (status in ('OPEN', 'IN_PROGRESS', 'CLOSED')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index customer_enquiries_created_at_idx on public.customer_enquiries (created_at desc);

create table public.counterfeit_reports (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references auth.users (id) on delete cascade,
  product_id uuid references public.registered_products (id) on delete set null,
  verification_code_id uuid references public.verification_codes (id) on delete set null,
  description text not null check (char_length(trim(description)) between 1 and 8000),
  status text not null default 'OPEN' check (status in ('OPEN', 'IN_REVIEW', 'RESOLVED')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index counterfeit_reports_created_at_idx on public.counterfeit_reports (created_at desc);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users (id) on delete set null,
  action text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  entity_type text not null,
  entity_id uuid,
  created_at timestamptz not null default now()
);

create index audit_logs_created_at_idx on public.audit_logs (created_at desc);

create table public.admin_write_limits (
  user_id uuid primary key references auth.users (id) on delete cascade,
  window_started_at timestamptz not null,
  operation_count integer not null check (operation_count >= 0)
);

create table public.verification_rate_limits (
  requester_hash bytea primary key,
  window_started_at timestamptz not null,
  request_count integer not null check (request_count >= 0)
);
create index verification_rate_limits_window_idx
  on public.verification_rate_limits (window_started_at);

alter table public.verification_records enable row level security;
alter table public.companies enable row level security;
alter table public.product_batches enable row level security;
alter table public.notifications enable row level security;
alter table public.customer_enquiries enable row level security;
alter table public.counterfeit_reports enable row level security;
alter table public.audit_logs enable row level security;
alter table public.admin_write_limits enable row level security;
alter table public.verification_rate_limits enable row level security;

revoke all on public.companies, public.registered_products, public.product_batches,
  public.verification_codes, public.verification_records, public.notifications,
  public.customer_enquiries, public.counterfeit_reports, public.audit_logs,
  public.admin_write_limits, public.verification_rate_limits
  from public, anon, authenticated;

grant select, insert, update, delete
  on public.companies, public.registered_products, public.product_batches
  to authenticated;
grant select (id, product_id, batch_id, batch_or_serial, is_flagged,
  verification_count, is_active, created_at, last_verified_at, created_by),
  update (is_flagged, is_active)
  on public.verification_codes to authenticated;
grant select on public.verification_records to authenticated;
grant select on public.notifications to anon, authenticated;
grant insert, update, delete on public.notifications to authenticated;
grant select, insert on public.customer_enquiries, public.counterfeit_reports
  to authenticated;
grant update (status) on public.customer_enquiries, public.counterfeit_reports
  to authenticated;
grant select on public.audit_logs to authenticated;

create policy "Administrators manage companies"
  on public.companies for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
create policy "Administrators manage registered products"
  on public.registered_products for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
create policy "Administrators manage product batches"
  on public.product_batches for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
create policy "Administrators manage verification codes"
  on public.verification_codes for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
create policy "Customers and administrators read permitted verification history"
  on public.verification_records for select to authenticated
  using (customer_id = (select auth.uid()) or (select public.is_admin()));
create policy "Anyone reads published notifications"
  on public.notifications for select to anon, authenticated
  using (is_published or (select public.is_admin()));
create policy "Administrators manage notifications"
  on public.notifications for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
create policy "Customers read their own enquiries"
  on public.customer_enquiries for select to authenticated
  using (customer_id = (select auth.uid()) or (select public.is_admin()));
create policy "Customers create their own enquiries"
  on public.customer_enquiries for insert to authenticated
  with check (customer_id = (select auth.uid()));
create policy "Administrators update enquiries"
  on public.customer_enquiries for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
create policy "Customers read their own counterfeit reports"
  on public.counterfeit_reports for select to authenticated
  using (customer_id = (select auth.uid()) or (select public.is_admin()));
create policy "Customers create their own counterfeit reports"
  on public.counterfeit_reports for insert to authenticated
  with check (customer_id = (select auth.uid()));
create policy "Administrators update counterfeit reports"
  on public.counterfeit_reports for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));
create policy "Administrators read audit logs"
  on public.audit_logs for select to authenticated
  using ((select public.is_admin()));

create function public.enforce_admin_write_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  request_role text := coalesce(auth.role(), '');
  current_count integer;
begin
  if actor_id is not null then
    if not public.is_admin() then
      raise exception 'Administrator access required';
    end if;

    insert into public.admin_write_limits as limits (user_id, window_started_at, operation_count)
    values (actor_id, now(), 1)
    on conflict (user_id) do update
      set window_started_at = case
            when limits.window_started_at <= now() - interval '1 minute' then now()
            else limits.window_started_at
          end,
          operation_count = case
            when limits.window_started_at <= now() - interval '1 minute' then 1
            else least(limits.operation_count + 1, 61)
          end
    returning operation_count into current_count;

    if current_count > 60 then
      raise exception 'Administrator write rate limit exceeded';
    end if;
  elsif request_role not in ('', 'service_role', 'postgres') then
    raise exception 'Administrator access required';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_admin_write_limit() from public, anon, authenticated;

create function public.audit_admin_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  entity_data jsonb;
  entity_id uuid;
begin
  if tg_table_name = 'verification_codes' and tg_op = 'UPDATE' then
    if old.verification_count is distinct from new.verification_count
      and old.is_flagged is not distinct from new.is_flagged
      and old.is_active is not distinct from new.is_active then
      return new;
    end if;
  end if;
  if not public.is_admin() and coalesce(auth.role(), '') not in ('service_role', 'postgres', '') then
    raise exception 'Administrator access required';
  end if;
  entity_data := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  entity_id := coalesce(
    nullif(entity_data ->> 'id', ''),
    nullif(entity_data ->> 'user_id', '')
  )::uuid;

  insert into public.audit_logs (actor_id, action, entity_type, entity_id)
  values (auth.uid(), tg_op, tg_table_name, entity_id);

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function public.audit_admin_change() from public, anon, authenticated;

create trigger admin_write_guard_companies
  before insert or update or delete on public.companies
  for each row execute function public.enforce_admin_write_limit();
create trigger admin_write_guard_products
  before insert or update or delete on public.registered_products
  for each row execute function public.enforce_admin_write_limit();
create trigger admin_write_guard_batches
  before insert or update or delete on public.product_batches
  for each row execute function public.enforce_admin_write_limit();
create trigger admin_write_guard_codes
  before insert or update or delete on public.verification_codes
  for each row execute function public.enforce_admin_write_limit();
create trigger admin_write_guard_notifications
  before insert or update or delete on public.notifications
  for each row execute function public.enforce_admin_write_limit();
create trigger admin_write_guard_enquiries
  before update or delete on public.customer_enquiries
  for each row execute function public.enforce_admin_write_limit();
create trigger admin_write_guard_reports
  before update or delete on public.counterfeit_reports
  for each row execute function public.enforce_admin_write_limit();

create trigger audit_companies
  after insert or update or delete on public.companies
  for each row execute function public.audit_admin_change();
create trigger audit_products
  after insert or update or delete on public.registered_products
  for each row execute function public.audit_admin_change();
create trigger audit_batches
  after insert or update or delete on public.product_batches
  for each row execute function public.audit_admin_change();
create trigger audit_codes
  after insert or update or delete on public.verification_codes
  for each row execute function public.audit_admin_change();
create trigger audit_notifications
  after insert or update or delete on public.notifications
  for each row execute function public.audit_admin_change();
create trigger audit_enquiries
  after update or delete on public.customer_enquiries
  for each row execute function public.audit_admin_change();
create trigger audit_reports
  after update or delete on public.counterfeit_reports
  for each row execute function public.audit_admin_change();
create trigger audit_admin_roles
  after insert or update or delete on public.admin_roles
  for each row execute function public.audit_admin_change();

create function public.create_verification_code(p_batch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_batch public.product_batches%rowtype;
  generated_code text;
  generated_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Administrator access required';
  end if;

  select batch_row.*
  into selected_batch
  from public.product_batches as batch_row
  join public.registered_products as product_row
    on product_row.id = batch_row.product_id
  where batch_row.id = p_batch_id
    and batch_row.is_active
    and product_row.is_active
  for update of batch_row;

  if not found then
    raise exception 'Active batch not found';
  end if;

  loop
    generated_code := 'VS-' || upper(encode(extensions.gen_random_bytes(12), 'hex'));
    exit when not exists (
      select 1
      from public.verification_codes
      where code_hash = extensions.digest(convert_to(generated_code, 'UTF8'), 'sha256')
    );
  end loop;

  insert into public.verification_codes (
    product_id,
    batch_id,
    code_hash,
    batch_or_serial,
    created_by
  )
  values (
    selected_batch.product_id,
    selected_batch.id,
    extensions.digest(convert_to(generated_code, 'UTF8'), 'sha256'),
    coalesce(selected_batch.serial_number, selected_batch.batch_number),
    auth.uid()
  )
  returning id into generated_id;

  return jsonb_build_object(
    'id', generated_id,
    'code', generated_code,
    'batch_id', selected_batch.id
  );
end;
$$;

revoke all on function public.create_verification_code(uuid) from public, anon;
grant execute on function public.create_verification_code(uuid) to authenticated;

create function public.get_admin_analytics()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  top_products jsonb;
begin
  if not public.is_admin() then
    raise exception 'Administrator access required';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'product_id', scanned.product_id,
        'product_name', scanned.product_name,
        'company_name', scanned.company_name,
        'scan_count', scanned.scan_count
      )
      order by scanned.scan_count desc, scanned.product_name
    ),
    '[]'::jsonb
  )
  into top_products
  from (
    select
      product_row.id as product_id,
      product_row.name as product_name,
      company_row.name as company_name,
      count(record_row.id) as scan_count
    from public.verification_records as record_row
    join public.registered_products as product_row
      on product_row.id = record_row.product_id
    left join public.companies as company_row
      on company_row.id = product_row.company_id
    where record_row.status in ('AUTHENTIC', 'SUSPICIOUS')
    group by product_row.id, product_row.name, company_row.name
    order by count(record_row.id) desc, product_row.name
    limit 5
  ) as scanned;

  return jsonb_build_object(
    'total_customers', (
      select count(*)
      from public.profiles as profile_row
      where not exists (
        select 1
        from public.admin_roles as role_row
        where role_row.user_id = profile_row.id
      )
    ),
    'total_companies', (select count(*) from public.companies where is_active),
    'total_products', (select count(*) from public.registered_products where is_active),
    'total_scans', (select count(*) from public.verification_records),
    'successful_verifications', (
      select count(*) from public.verification_records where status = 'AUTHENTIC'
    ),
    'suspicious_attempts', (
      select count(*) from public.verification_records where status = 'SUSPICIOUS'
    ),
    'unrecognised_attempts', (
      select count(*) from public.verification_records where status = 'UNRECOGNISED'
    ),
    'most_scanned_products', top_products
  );
end;
$$;

revoke all on function public.get_admin_analytics() from public, anon;
grant execute on function public.get_admin_analytics() to authenticated;

create function public.purge_expired_verisure_data()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  deleted_verifications bigint;
  deleted_enquiries bigint;
  deleted_reports bigint;
  deleted_audit_logs bigint;
begin
  if coalesce(auth.role(), '') not in ('service_role', 'postgres', '') then
    raise exception 'Maintenance access required';
  end if;

  delete from public.verification_records
  where created_at < now() - interval '365 days';
  get diagnostics deleted_verifications = row_count;

  delete from public.customer_enquiries
  where status = 'CLOSED'
    and updated_at < now() - interval '365 days';
  get diagnostics deleted_enquiries = row_count;

  delete from public.counterfeit_reports
  where status = 'RESOLVED'
    and updated_at < now() - interval '365 days';
  get diagnostics deleted_reports = row_count;

  delete from public.audit_logs
  where created_at < now() - interval '2 years';
  get diagnostics deleted_audit_logs = row_count;

  return jsonb_build_object(
    'verification_records', deleted_verifications,
    'customer_enquiries', deleted_enquiries,
    'counterfeit_reports', deleted_reports,
    'audit_logs', deleted_audit_logs
  );
end;
$$;

revoke all on function public.purge_expired_verisure_data() from public, anon, authenticated;
grant execute on function public.purge_expired_verisure_data() to service_role;

create function public.consume_verification_rate_limit(p_requester_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_count integer;
  checked_at timestamptz := now();
  requester_digest bytea;
begin
  if p_requester_hash is null or p_requester_hash !~ '^[A-Fa-f0-9]{64}$' then
    raise exception 'Invalid rate-limit key';
  end if;
  requester_digest := decode(p_requester_hash, 'hex');

  delete from public.verification_rate_limits
  where window_started_at < checked_at - interval '1 day';

  insert into public.verification_rate_limits as limits (
    requester_hash,
    window_started_at,
    request_count
  )
  values (requester_digest, checked_at, 1)
  on conflict (requester_hash) do update
    set window_started_at = case
          when limits.window_started_at <= checked_at - interval '1 minute' then checked_at
          else limits.window_started_at
        end,
        request_count = case
          when limits.window_started_at <= checked_at - interval '1 minute' then 1
          else least(limits.request_count + 1, 61)
        end
  returning request_count into current_count;

  return current_count <= 60;
end;
$$;

revoke all on function public.consume_verification_rate_limit(text) from public, anon, authenticated;
grant execute on function public.consume_verification_rate_limit(text) to service_role;

drop function public.verify_product_code(text);

create function public.verify_product_code(p_code text, p_customer_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_code text := upper(btrim(coalesce(p_code, '')));
  registered_code public.verification_codes%rowtype;
  registered_product public.registered_products%rowtype;
  registered_batch public.product_batches%rowtype;
  registered_company public.companies%rowtype;
  checked_at timestamptz := now();
  response_status text;
  verification_id bigint;
  response_product jsonb := null;
begin
  if normalized_code !~ '^[A-Z0-9][A-Z0-9-]{5,79}$' then
    response_status := 'UNRECOGNISED';
  else
    select code_row, product_row, batch_row, company_row
    into registered_code, registered_product, registered_batch, registered_company
    from public.verification_codes as code_row
    join public.registered_products as product_row
      on product_row.id = code_row.product_id
    left join public.product_batches as batch_row
      on batch_row.id = code_row.batch_id
    left join public.companies as company_row
      on company_row.id = product_row.company_id
    where code_row.code_hash = extensions.digest(
        convert_to(normalized_code, 'UTF8'),
        'sha256'
      )
      and product_row.is_active
      and (product_row.company_id is null or company_row.is_active)
    for update of code_row;

    if not found then
      response_status := 'UNRECOGNISED';
    else
      response_status := case
        when registered_code.is_flagged
          or not registered_code.is_active
          or registered_code.verification_count > 0
          or (registered_batch.id is not null and not registered_batch.is_active)
          then 'SUSPICIOUS'
        else 'AUTHENTIC'
      end;

      update public.verification_codes
      set verification_count = verification_count + 1,
          last_verified_at = checked_at
      where id = registered_code.id;

      response_product := jsonb_build_object(
        'name', registered_product.name,
        'manufacturer', coalesce(registered_company.name, registered_product.manufacturer),
        'image_url', registered_product.product_image_url,
        'category', registered_product.category
      );
    end if;
  end if;

  insert into public.verification_records (
    verification_code_id,
    product_id,
    customer_id,
    status,
    created_at
  )
  values (
    case when response_product is null then null else registered_code.id end,
    case when response_product is null then null else registered_product.id end,
    p_customer_id,
    response_status,
    checked_at
  )
  returning id into verification_id;

  return jsonb_build_object(
    'status', response_status,
    'product', response_product,
    'batch_or_serial', case
      when response_product is null then null
      else coalesce(
        nullif(registered_code.batch_or_serial, ''),
        registered_batch.serial_number,
        registered_batch.batch_number
      )
    end,
    'verified_at', checked_at,
    'verification_id', verification_id
  );
end;
$$;

revoke all on function public.verify_product_code(text, uuid)
  from public, anon, authenticated;
grant execute on function public.verify_product_code(text, uuid) to service_role;

create or replace function public.set_company_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger on_company_updated
  before update on public.companies
  for each row execute function public.set_company_updated_at();
create trigger on_registered_product_updated
  before update on public.registered_products
  for each row execute function public.set_company_updated_at();
create trigger on_product_batch_updated
  before update on public.product_batches
  for each row execute function public.set_company_updated_at();
create trigger on_notification_updated
  before update on public.notifications
  for each row execute function public.set_company_updated_at();
create trigger on_customer_enquiry_updated
  before update on public.customer_enquiries
  for each row execute function public.set_company_updated_at();
create trigger on_counterfeit_report_updated
  before update on public.counterfeit_reports
  for each row execute function public.set_company_updated_at();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'verisure-catalog',
  'verisure-catalog',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy "Catalog images are publicly readable"
  on storage.objects for select to public
  using (bucket_id = 'verisure-catalog');
create policy "Administrators upload catalog images"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'verisure-catalog'
    and (select public.is_admin())
  );
create policy "Administrators update catalog images"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'verisure-catalog'
    and (select public.is_admin())
  )
  with check (
    bucket_id = 'verisure-catalog'
    and (select public.is_admin())
  );
create policy "Administrators delete catalog images"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'verisure-catalog'
    and (select public.is_admin())
  );
