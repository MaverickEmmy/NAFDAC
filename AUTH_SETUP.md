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

Apply the profile schema and deploy account deletion:

```powershell
npx.cmd supabase login
npx.cmd supabase link --project-ref <project-ref>
npx.cmd supabase db push
npx.cmd supabase secrets set APP_ALLOWED_ORIGINS=http://localhost:5173,http://127.0.0.1:5173,https://<your-production-domain>
npx.cmd supabase functions deploy delete-account
```

The Edge Function uses Supabase's server-side `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` environment values. Do not copy the service-role key into this repository or into `.env.local`. The function verifies the caller's access token and deletes only that caller's Auth user; the profile row is removed by its `ON DELETE CASCADE` foreign key.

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
- Replace the prototype's terms text with reviewed Terms and Privacy content and update the terms version in the migration/function before collecting consent.
- Use HTTPS in production; register only exact production origins and redirect URLs.
- Deletion removes the Auth user and cascades the profile. Decide and document any legal retention requirements before production use.
- Verification history remains browser-local and is not included in account deletion because it is not uploaded to Supabase.
