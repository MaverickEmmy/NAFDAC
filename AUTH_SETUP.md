# VeriSure authentication setup

The app uses Supabase Auth. Until the external setup below is complete, email registration/recovery, Google OAuth, and SMS OTP stay disabled. The Supabase publishable/anon key is browser-visible by design; never use a service-role or secret key in a `VITE_*` variable.

## 1. Create a Supabase project

1. Sign in at [supabase.com/dashboard](https://supabase.com/dashboard) and choose **New project**.
2. Select your organization, enter a project name, create a strong database password, and choose a region close to your customers. Save the database password in a password manager; it is not the browser API key and must not go into this repository.
3. Wait until the project is provisioned. In **Project Settings → API**, copy the **Project URL** and the **publishable key** (or legacy **anon/public** key). Never copy the `service_role` or secret key into the website.
4. From the project dashboard, note the project reference shown in **Project Settings → General**. You will use it when linking the Supabase CLI.

## 2. Install and configure

```powershell
npm.cmd install
Copy-Item .env.example .env.local
```

In `.env.local`, set:

```text
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<publishable-or-anon-key>
VITE_EMAIL_DELIVERY_ENABLED=false
VITE_GOOGLE_OAUTH_ENABLED=false
VITE_PHONE_OTP_ENABLED=false
```

The three feature flags must remain `false` until each provider has been configured and tested in the Supabase project. Restart Vite after editing environment values.

Apply the profile, product-verification, administrator, and customer-engagement schemas, then deploy the Edge Functions:

```powershell
npx.cmd supabase login
npx.cmd supabase link --project-ref <project-ref>
npx.cmd supabase db push
npx.cmd supabase secrets set APP_ALLOWED_ORIGINS=http://localhost:5173,http://127.0.0.1:5173,https://<your-production-domain>
npx.cmd supabase secrets set RATE_LIMIT_SECRET=<unique-random-server-only-secret>
npx.cmd supabase functions deploy delete-account
npx.cmd supabase functions deploy verify-product
npx.cmd supabase functions deploy cleanup-report-photos
```

The account-deletion Edge Function verifies the caller's access token and deletes only that caller's Auth user; the profile row is removed by its `ON DELETE CASCADE` foreign key. Edge Functions use Supabase's server-side environment values. Do not copy the service-role key into this repository or into `.env.local`.

`RATE_LIMIT_SECRET` must be a high-entropy secret, kept only in Supabase Edge Function secrets. Do not use a `VITE_*` variable or expose it in browser code. `APP_ALLOWED_ORIGINS` must contain the exact browser origins used by local development and production; remove development origins before launch if they are no longer needed.

The administrator portal is a separate `/admin.html` entry point. Its initial login is not sufficient for access: the backend checks `admin_roles` for the authenticated user, and table policies repeat that check. There is no customer sign-up or profile-edit path that can grant an administrator role.

To provision an administrator, first create the user's Auth account through a trusted Supabase project-owner workflow and confirm the email. Then run this in the SQL editor, substituting the Auth user's UUID:

```sql
do $$
declare
  target_admin uuid;
begin
  select id into target_admin
  from auth.users
  where id = '<AUTH_USER_UUID>'::uuid
    and email_confirmed_at is not null;

  if target_admin is null then
    raise exception 'No confirmed Auth user found for that UUID';
  end if;

  insert into public.admin_roles (user_id)
  values (target_admin)
  on conflict (user_id) do nothing;
end;
$$;
```

Only project owners should run role-provisioning SQL. To revoke access, delete that user's row from `public.admin_roles`. Role changes are recorded in the administrator audit log. Add companies and products only from trusted registration data in the protected portal; no sample records or production administrator accounts are created by these migrations.

The migrations create the public `verisure-catalog` bucket for catalog imagery and the private `customer-reports` bucket for counterfeit-report photos. Confirm the catalog's public setting is intentional. The app removes photo metadata before upload; keep report photos private and do not expose service-role credentials.

Verification records and in-app notifications are retained for 365 days; closed customer enquiries and resolved counterfeit reports are also removed after 365 days, and audit records after two years. Open customer cases are retained until closed/resolved. The daily retention function also purges expired verification rate-limit digests and queues photos belonging to deleted reports. Schedule `select public.purge_expired_verisure_data();` daily using Supabase Cron (enable `pg_cron` if needed). The maintenance function is restricted to the service role and project owner.

Schedule the deployed `cleanup-report-photos` Edge Function to run daily as a separate trusted job, using the Supabase service-role bearer token for its authorization header. It drains the private-photo cleanup queue created by retention. Do not expose that token in the frontend or to customers; configure the scheduler with a server-side secret. Until both jobs are scheduled, expired report photos may remain in private storage and queued objects will not be removed.

Company follows, in-app notifications, customer enquiries, counterfeit reports and preference controls are database-backed. Marketing notices are in-app only and require both profile marketing consent and the notification preference. Approximate country collection is off by default and stored only for signed-in customers who opt in; raw IP addresses are not stored by the application. This is not a manufacturing-location signal. Cookie choices are stored in the browser; this implementation has no analytics or marketing trackers configured, so opting into those categories does not currently activate tracking.

The Privacy Policy and Terms and Conditions in the app are owner-review drafts, not legal advice or legal approval. The operator legal identity, privacy contact, hosting region, subprocessors, governing law and dispute details are not configured. Complete these details, confirm data-retention and rights-request procedures, and obtain qualified review before public launch. No address, legal identity or regulatory endorsement should be inferred from the drafts.

The public `verify-product` function validates each code through a database function using the server-side service-role key. Direct client access to product records and verification-code hashes is revoked. Register companies, products, batches, and codes in the protected administrator portal. Generated codes are stored as SHA-256 digests and displayed only once; save the plaintext code securely for packaging.

The first successful lookup of a registered, unflagged code returns `AUTHENTIC`; later lookups, inactive batches, or codes explicitly flagged by administrators return `SUSPICIOUS`. Unknown codes return `UNRECOGNISED`. The database increments the code counter atomically and records the result without storing raw codes or precise verification locations. The signed-in customer's ID is attached to the server record and protected by row-level security. The customer-facing history is also saved locally in the current browser. A first code match still cannot prove that the physical product is genuine, because a copied QR code can be scanned first. No product records are seeded; verification remains unavailable until trusted products and unique codes are added through the protected administrator portal.

Camera scanning requires a secure context (HTTPS or localhost) and browser camera permission. If permission is denied or camera access is unavailable, customers can enter the printed verification code manually.

## 3. Configure email authentication

In **Supabase Dashboard → Authentication → URL Configuration**:

- Set **Site URL** to `https://<your-production-domain>` (use `http://localhost:5173` for local-only development).
- Add redirect URLs `http://localhost:5173`, `http://127.0.0.1:5173`, and `https://<your-production-domain>`.

In **Authentication → Providers → Email**, enable email/password sign-in and email confirmations. Configure a production SMTP provider in **Project Settings → Authentication → SMTP Settings**, verify its sender domain, and send test messages for signup verification and password recovery. Only then set `VITE_EMAIL_DELIVERY_ENABLED=true`.

The frontend redirects confirmation and recovery links to the app origin (`window.location.origin`). Keep these exact origins on Supabase's redirect allowlist.

## 4. Configure Google OAuth

1. In Google Cloud Console, select or create a project and configure the OAuth consent screen.
2. Create an **OAuth client ID → Web application**.
3. Add authorized JavaScript origins:
   - `http://localhost:5173`
   - `http://127.0.0.1:5173`
   - `https://<your-production-domain>`
4. In Supabase Dashboard → **Authentication → Providers → Google**, enable Google and copy the Supabase callback URL shown on that page. It has this form:
   - `https://<project-ref>.supabase.co/auth/v1/callback`
5. Add that exact URL to **Authorized redirect URIs** in Google Cloud. Paste the Google client ID and client secret into the Supabase provider settings only. Never put the Google client secret in frontend environment variables.
6. Confirm the app origins are also on Supabase's **Authentication → URL Configuration → Redirect URLs** allowlist. Test sign-in and sign-up with a Google account in local and production environments.
7. Only after both flows work, set `VITE_GOOGLE_OAUTH_ENABLED=true`.

The app uses PKCE and redirects back to the same app origin. Supabase's `/auth/v1/callback` is Google's redirect URI; it is not the app's redirect URI.

## 5. Configure optional phone OTP

Configure an SMS provider and phone authentication in **Supabase Dashboard → Authentication → Providers / SMS**. Set message templates and delivery limits, then test sending and verifying a code with a real test number. Only then set `VITE_PHONE_OTP_ENABLED=true`. Without that flag, customers can save an E.164-formatted phone number as unverified, but no SMS is sent.

## 6. Security and launch checks

- Keep the `profiles` RLS policies and grants from the migration enabled. Do not expose service-role credentials.
- Configure Supabase Auth rate limits and CAPTCHA/abuse controls before public launch.
- Replace the draft Terms and Privacy content with owner-approved text, configure a monitored privacy contact and data-rights process, and update the terms version in the migration/function before collecting consent.
- Use HTTPS in production; register only exact production origins and redirect URLs.
- Deletion removes the Auth user and cascades the profile. Decide and document any legal retention requirements before production use.
- Verification history remains browser-local and is not included in account deletion because it is not uploaded to Supabase.
- Configure and test daily database-retention and private-photo-cleanup jobs. Confirm provider log and backup retention separately.
