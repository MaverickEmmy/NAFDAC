create table public.company_follows (
  user_id uuid not null references auth.users (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, company_id)
);

alter table public.company_follows enable row level security;
revoke all on public.company_follows from public, anon, authenticated;
grant select, insert, delete on public.company_follows to authenticated;

create policy "Customers manage their own company follows"
  on public.company_follows for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create table public.customer_notification_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  marketing_enabled boolean not null default false,
  verification_alerts_enabled boolean not null default true,
  location_intelligence_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.customer_notification_preferences enable row level security;
revoke all on public.customer_notification_preferences from public, anon, authenticated;
grant select on public.customer_notification_preferences to authenticated;

create policy "Customers read their own notification preferences"
  on public.customer_notification_preferences for select to authenticated
  using (user_id = (select auth.uid()));

create table public.customer_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('NEW_PRODUCT', 'COMPANY_ANNOUNCEMENT', 'VERIFICATION_ALERT')),
  title text not null check (char_length(trim(title)) between 1 and 160),
  body text not null check (char_length(trim(body)) between 1 and 2000),
  company_id uuid references public.companies (id) on delete set null,
  product_id uuid references public.registered_products (id) on delete set null,
  source_notification_id uuid references public.notifications (id) on delete cascade,
  source_verification_id bigint references public.verification_records (id) on delete cascade,
  is_marketing boolean not null default false,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create unique index customer_notifications_source_announcement_idx
  on public.customer_notifications (user_id, source_notification_id)
  where source_notification_id is not null;
create unique index customer_notifications_source_verification_idx
  on public.customer_notifications (user_id, source_verification_id)
  where source_verification_id is not null;
create unique index customer_notifications_source_product_idx
  on public.customer_notifications (user_id, product_id)
  where kind = 'NEW_PRODUCT' and product_id is not null;
create index customer_notifications_user_date_idx
  on public.customer_notifications (user_id, created_at desc);
create index customer_notifications_unread_idx
  on public.customer_notifications (user_id, created_at desc)
  where not is_read;

alter table public.customer_notifications enable row level security;
revoke all on public.customer_notifications from public, anon, authenticated;
grant select on public.customer_notifications to authenticated;
grant update (is_read) on public.customer_notifications to authenticated;

create policy "Customers read their own notifications"
  on public.customer_notifications for select to authenticated
  using (user_id = (select auth.uid()));
create policy "Customers mark their own notifications read"
  on public.customer_notifications for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter table public.customer_enquiries
  add column customer_name text check (
    customer_name is null or char_length(trim(customer_name)) between 1 and 160
  ),
  add column customer_email text check (
    customer_email is null or (
      char_length(customer_email) <= 254
      and customer_email ~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$'
    )
  );

alter table public.counterfeit_reports
  add column product_name text not null default '' check (char_length(product_name) <= 160),
  add column submitted_code_hash bytea,
  add column photo_path text check (
    photo_path is null or char_length(photo_path) <= 300
  );

grant select (id, customer_id, subject, message, status, created_at, updated_at,
  customer_name, customer_email)
  on public.customer_enquiries to authenticated;
revoke insert on public.customer_enquiries from authenticated;
revoke select on public.counterfeit_reports from authenticated;
grant select (id, customer_id, product_id, verification_code_id, description,
  status, created_at, updated_at, product_name, photo_path)
  on public.counterfeit_reports to authenticated;
revoke insert on public.counterfeit_reports from authenticated;

alter table public.verification_records
  add column country_code text check (
    country_code is null or country_code ~ '^[A-Z]{2}$'
  );

create table public.report_photo_cleanup_queue (
  id bigint generated always as identity primary key,
  object_path text not null unique,
  queued_at timestamptz not null default now()
);
alter table public.report_photo_cleanup_queue enable row level security;
revoke all on public.report_photo_cleanup_queue from public, anon, authenticated;
grant select, delete on public.report_photo_cleanup_queue to service_role;

create function public.queue_counterfeit_photo_cleanup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.photo_path is not null then
    insert into public.report_photo_cleanup_queue (object_path)
    values (old.photo_path)
    on conflict (object_path) do nothing;
  end if;
  return old;
end;
$$;

revoke all on function public.queue_counterfeit_photo_cleanup() from public, anon, authenticated;
create trigger queue_counterfeit_report_photo
  before delete on public.counterfeit_reports
  for each row execute function public.queue_counterfeit_photo_cleanup();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'customer-reports',
  'customer-reports',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy "Customers upload their own report photos"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'customer-reports'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "Customers and administrators read report photos"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'customer-reports'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or (select public.is_admin())
    )
  );
create policy "Customers and administrators delete report photos"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'customer-reports'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or (select public.is_admin())
    )
  );

create function public.get_company_directory()
returns table (
  id uuid,
  name text,
  description text,
  logo_url text,
  website_url text,
  product_count bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    company_row.id,
    company_row.name,
    company_row.description,
    company_row.logo_url,
    company_row.website_url,
    count(product_row.id)
  from public.companies as company_row
  left join public.registered_products as product_row
    on product_row.company_id = company_row.id
    and product_row.is_active
  where company_row.is_active
  group by company_row.id
  order by company_row.name;
$$;
revoke all on function public.get_company_directory() from public;
grant execute on function public.get_company_directory() to anon, authenticated;

create function public.update_customer_notification_preferences(
  p_marketing_enabled boolean,
  p_verification_alerts_enabled boolean,
  p_location_intelligence_enabled boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  has_marketing_consent boolean;
begin
  if current_user_id is null then
    raise exception 'Authentication required';
  end if;

  select profile_row.marketing_consent
  into has_marketing_consent
  from public.profiles as profile_row
  where profile_row.id = current_user_id;

  if not found then
    raise exception 'Customer profile not found';
  end if;
  if p_marketing_enabled and not has_marketing_consent then
    raise exception 'Give marketing consent in your profile before enabling company updates';
  end if;

  insert into public.customer_notification_preferences (
    user_id,
    marketing_enabled,
    verification_alerts_enabled,
    location_intelligence_enabled,
    updated_at
  )
  values (
    current_user_id,
    coalesce(p_marketing_enabled, false),
    coalesce(p_verification_alerts_enabled, true),
    coalesce(p_location_intelligence_enabled, false),
    now()
  )
  on conflict (user_id) do update
    set marketing_enabled = excluded.marketing_enabled,
        verification_alerts_enabled = excluded.verification_alerts_enabled,
        location_intelligence_enabled = excluded.location_intelligence_enabled,
        updated_at = now();

  if not coalesce(p_marketing_enabled, false) then
    delete from public.customer_notifications
    where user_id = current_user_id
      and is_marketing;
  end if;
end;
$$;
revoke all on function public.update_customer_notification_preferences(boolean, boolean, boolean)
  from public, anon;
grant execute on function public.update_customer_notification_preferences(boolean, boolean, boolean)
  to authenticated;

create function public.disable_marketing_notifications_without_consent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not new.marketing_consent then
    update public.customer_notification_preferences
    set marketing_enabled = false,
        updated_at = now()
    where user_id = new.id
      and marketing_enabled;
    delete from public.customer_notifications
    where user_id = new.id
      and is_marketing;
  end if;
  return new;
end;
$$;
revoke all on function public.disable_marketing_notifications_without_consent()
  from public, anon, authenticated;
create trigger disable_marketing_on_consent_withdrawal
  after update of marketing_consent on public.profiles
  for each row
  when (old.marketing_consent is distinct from new.marketing_consent)
  execute function public.disable_marketing_notifications_without_consent();

create function public.submit_customer_enquiry(
  p_customer_name text,
  p_customer_email text,
  p_subject text,
  p_message text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  enquiry_id uuid;
begin
  if current_user_id is null then
    raise exception 'Sign in to submit a customer enquiry';
  end if;
  if char_length(trim(coalesce(p_customer_name, ''))) not between 1 and 160
    or char_length(trim(coalesce(p_customer_email, ''))) > 254
    or p_customer_email !~* '^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$'
    or char_length(trim(coalesce(p_subject, ''))) not between 1 and 180
    or char_length(trim(coalesce(p_message, ''))) not between 1 and 8000 then
    raise exception 'Check the enquiry name, email, subject and message';
  end if;
  if (
    select count(*)
    from public.customer_enquiries as enquiry_row
    where enquiry_row.customer_id = current_user_id
      and enquiry_row.created_at > now() - interval '1 hour'
  ) >= 5 then
    raise exception 'Too many enquiries. Try again later.';
  end if;

  insert into public.customer_enquiries (
    customer_id, customer_name, customer_email, subject, message
  )
  values (
    current_user_id,
    trim(p_customer_name),
    lower(trim(p_customer_email)),
    trim(p_subject),
    trim(p_message)
  )
  returning id into enquiry_id;
  return enquiry_id;
end;
$$;
revoke all on function public.submit_customer_enquiry(text, text, text, text)
  from public, anon;
grant execute on function public.submit_customer_enquiry(text, text, text, text)
  to authenticated;

create function public.submit_counterfeit_report(
  p_product_name text,
  p_verification_code text,
  p_description text,
  p_photo_path text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  normalized_code text := nullif(upper(btrim(coalesce(p_verification_code, ''))), '');
  resolved_code public.verification_codes%rowtype;
  report_id uuid;
begin
  if current_user_id is null then
    raise exception 'Sign in to submit a counterfeit report';
  end if;
  if char_length(trim(coalesce(p_product_name, ''))) not between 1 and 160
    or char_length(trim(coalesce(p_description, ''))) not between 1 and 8000 then
    raise exception 'Enter the product name and describe the concern';
  end if;
  if normalized_code is not null
    and normalized_code !~ '^[A-Z0-9][A-Z0-9-]{5,79}$' then
    raise exception 'Enter a valid verification code';
  end if;
  if p_photo_path is not null and (
    left(p_photo_path, char_length(current_user_id::text) + 1) <> (current_user_id::text || '/')
    or p_photo_path ~ '(^|/)\.\.(/|$)'
  ) then
    raise exception 'The report photograph path is invalid';
  end if;
  if (
    select count(*)
    from public.counterfeit_reports as report_row
    where report_row.customer_id = current_user_id
      and report_row.created_at > now() - interval '1 day'
  ) >= 5 then
    raise exception 'Too many reports. Try again tomorrow.';
  end if;

  if normalized_code is not null then
    select code_row.*
    into resolved_code
    from public.verification_codes as code_row
    where code_row.code_hash = extensions.digest(convert_to(normalized_code, 'UTF8'), 'sha256')
    limit 1;
  end if;

  insert into public.counterfeit_reports (
    customer_id,
    product_id,
    verification_code_id,
    product_name,
    submitted_code_hash,
    description,
    photo_path
  )
  values (
    current_user_id,
    resolved_code.product_id,
    resolved_code.id,
    trim(p_product_name),
    case
      when normalized_code is null then null
      else extensions.digest(convert_to(normalized_code, 'UTF8'), 'sha256')
    end,
    trim(p_description),
    p_photo_path
  )
  returning id into report_id;
  return report_id;
end;
$$;
revoke all on function public.submit_counterfeit_report(text, text, text, text)
  from public, anon;
grant execute on function public.submit_counterfeit_report(text, text, text, text)
  to authenticated;

create function public.get_admin_verification_locations()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  country_activity jsonb;
begin
  if not public.is_admin() then
    raise exception 'Administrator access required';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'country_code', activity.country_code,
        'total_scans', activity.total_scans,
        'suspicious_scans', activity.suspicious_scans
      )
      order by activity.total_scans desc
    ),
    '[]'::jsonb
  )
  into country_activity
  from (
    select
      verification.country_code,
      count(*) as total_scans,
      count(*) filter (where verification.status = 'SUSPICIOUS') as suspicious_scans
    from public.verification_records as verification
    join public.customer_notification_preferences as preference_row
      on preference_row.user_id = verification.customer_id
      and preference_row.location_intelligence_enabled
    where verification.country_code is not null
      and verification.customer_id is not null
      and verification.created_at >= now() - interval '365 days'
    group by verification.country_code
    order by count(*) desc
    limit 10
  ) as activity;

  return country_activity;
end;
$$;
revoke all on function public.get_admin_verification_locations() from public, anon;
grant execute on function public.get_admin_verification_locations() to authenticated;

create function public.notify_followers_of_company_announcement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  publisher_name text := 'VeriSure';
begin
  if not new.is_published then
    return new;
  end if;
  if tg_op = 'UPDATE'
    and old.is_published
    and old.title is not distinct from new.title
    and old.body is not distinct from new.body
    and old.company_id is not distinct from new.company_id then
    return new;
  end if;

  if new.company_id is not null then
    select name into publisher_name
    from public.companies
    where id = new.company_id;
  end if;

  insert into public.customer_notifications (
    user_id, kind, title, body, company_id, source_notification_id, is_marketing
  )
  select
    profile_row.id,
    'COMPANY_ANNOUNCEMENT',
    new.title,
    publisher_name || ': ' || new.body,
    new.company_id,
    new.id,
    true
  from public.profiles as profile_row
  join public.customer_notification_preferences as preference_row
    on preference_row.user_id = profile_row.id
    and preference_row.marketing_enabled
  where profile_row.marketing_consent
    and (
      new.company_id is null
      or exists (
        select 1
        from public.company_follows as follow_row
        where follow_row.user_id = profile_row.id
          and follow_row.company_id = new.company_id
      )
    )
  on conflict do nothing;
  return new;
end;
$$;
revoke all on function public.notify_followers_of_company_announcement()
  from public, anon, authenticated;
create trigger notify_followers_of_announcement
  after insert or update of is_published, title, body, company_id
  on public.notifications
  for each row execute function public.notify_followers_of_company_announcement();

create function public.notify_followers_of_new_product()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  publisher_name text;
begin
  if not new.is_active or new.company_id is null then
    return new;
  end if;

  select name into publisher_name
  from public.companies
  where id = new.company_id
    and is_active;
  if publisher_name is null then
    return new;
  end if;

  insert into public.customer_notifications (
    user_id, kind, title, body, company_id, product_id, is_marketing
  )
  select
    profile_row.id,
    'NEW_PRODUCT',
    'New product from ' || publisher_name,
    new.name || ' has been added to the VeriSure product register.',
    new.company_id,
    new.id,
    true
  from public.profiles as profile_row
  join public.customer_notification_preferences as preference_row
    on preference_row.user_id = profile_row.id
    and preference_row.marketing_enabled
  join public.company_follows as follow_row
    on follow_row.user_id = profile_row.id
    and follow_row.company_id = new.company_id
  where profile_row.marketing_consent
  on conflict do nothing;
  return new;
end;
$$;
revoke all on function public.notify_followers_of_new_product()
  from public, anon, authenticated;
create trigger notify_followers_of_product
  after insert on public.registered_products
  for each row execute function public.notify_followers_of_new_product();

drop function public.verify_product_code(text, uuid);

create function public.verify_product_code(
  p_code text,
  p_customer_id uuid default null,
  p_country_code text default null
)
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
  normalized_country text := upper(btrim(coalesce(p_country_code, '')));
  stored_country text;
  response_status text;
  verification_id bigint;
  response_product jsonb := null;
begin
  if normalized_country !~ '^[A-Z]{2}$' or normalized_country in ('XX', 'T1') then
    normalized_country := null;
  end if;
  if p_customer_id is not null
    and normalized_country is not null
    and coalesce((
      select preference_row.location_intelligence_enabled
      from public.customer_notification_preferences as preference_row
      where preference_row.user_id = p_customer_id
    ), false) then
    stored_country := normalized_country;
  end if;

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
    country_code,
    created_at
  )
  values (
    case when response_product is null then null else registered_code.id end,
    case when response_product is null then null else registered_product.id end,
    p_customer_id,
    response_status,
    stored_country,
    checked_at
  )
  returning id into verification_id;

  if response_status = 'SUSPICIOUS'
    and p_customer_id is not null
    and coalesce((
      select preference_row.verification_alerts_enabled
      from public.customer_notification_preferences as preference_row
      where preference_row.user_id = p_customer_id
    ), true) then
    insert into public.customer_notifications (
      user_id, kind, title, body, product_id, source_verification_id
    )
    values (
      p_customer_id,
      'VERIFICATION_ALERT',
      'Unusual verification activity',
      'A code you checked has been used before or was flagged. Review the product and contact the manufacturer if you are concerned.',
      case when response_product is null then null else registered_product.id end,
      verification_id
    )
    on conflict do nothing;
  end if;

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

revoke all on function public.verify_product_code(text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.verify_product_code(text, uuid, text) to service_role;

create or replace function public.purge_expired_verisure_data()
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
  deleted_notifications bigint;
  deleted_rate_limit_keys bigint;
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

  delete from public.customer_notifications
  where created_at < now() - interval '365 days';
  get diagnostics deleted_notifications = row_count;

  delete from public.verification_rate_limits
  where window_started_at < now() - interval '1 day';
  get diagnostics deleted_rate_limit_keys = row_count;

  delete from public.audit_logs
  where created_at < now() - interval '2 years';
  get diagnostics deleted_audit_logs = row_count;

  return jsonb_build_object(
    'verification_records', deleted_verifications,
    'customer_enquiries', deleted_enquiries,
    'counterfeit_reports', deleted_reports,
    'customer_notifications', deleted_notifications,
    'verification_rate_limit_keys', deleted_rate_limit_keys,
    'audit_logs', deleted_audit_logs
  );
end;
$$;

create function public.get_report_photo_cleanup_batch(p_limit integer default 100)
returns table(id bigint, object_path text)
language sql
security definer
set search_path = ''
as $$
  select queue_row.id, queue_row.object_path
  from public.report_photo_cleanup_queue as queue_row
  order by queue_row.id
  limit least(greatest(coalesce(p_limit, 100), 1), 500);
$$;
revoke all on function public.get_report_photo_cleanup_batch(integer)
  from public, anon, authenticated;
grant execute on function public.get_report_photo_cleanup_batch(integer)
  to service_role;

create function public.complete_report_photo_cleanup(p_ids bigint[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_ids is null or cardinality(p_ids) > 500 then
    raise exception 'Invalid cleanup batch';
  end if;
  delete from public.report_photo_cleanup_queue
  where id = any(p_ids);
end;
$$;
revoke all on function public.complete_report_photo_cleanup(bigint[])
  from public, anon, authenticated;
grant execute on function public.complete_report_photo_cleanup(bigint[])
  to service_role;
