# Supabase accounts and data

Nutryza requires a Supabase account to use personal features. Profile data, food logs, favourites, and saved meal plans are read from and written to the signed-in user's Supabase account. The application keeps these values in memory while it is open; it does not persist nutrition data in browser storage, AsyncStorage, or a local database. The food catalogue remains bundled with the app.

The Supabase SDK may persist authentication tokens on the device so a user remains signed in. Those tokens are not nutrition or profile data. The web and mobile apps must be configured with the project URL and **publishable** key:

- Web: `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in `apps/web/.env.local`.
- Mobile: `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in `apps/mobile/.env`.

Apply the migrations in order before using personal features:

1. `supabase/migrations/20261127010000_account_sync.sql` creates the profile and food-entry tables, owner-scoped row-level security (RLS), and Realtime publication entries.
2. `supabase/migrations/20261129010000_user_preferences.sql` creates the owner-scoped preferences table for favourites and saved plans.

Configure Supabase Auth email redirects for the web origin and `nutryza://auth/callback`. Restart both dev servers after environment changes. Never put a Supabase `service_role` or secret key in either client. Client access uses the publishable key and authenticated-user RLS.

No existing local nutrition data is imported. After sign-in, the app waits for the account's Supabase data to load successfully before showing personal features. If the cloud connection or migration is unavailable, the app reports the error and does not fall back to storing personal data locally. Changes are synchronized through Supabase Realtime while clients are connected.

## Validation

- `npm test`, `npm run typecheck`, and `npm run build` validate app logic and compilation.
- `supabase test db` runs the RLS and Realtime publication checks in `supabase/tests/nutryza_rls.sql`; it requires the Supabase CLI and a Docker-backed local Supabase stack.
- `k6 run tests/load/account-sync.k6.js` exercises authenticated, read-only profile, food-entry, and preferences endpoints. It requires a dedicated test account. Remote runs are blocked unless explicitly authorized with `K6_ALLOW_REMOTE=true`; the GitHub workflow uses a disposable local Supabase stack.
- `python -m pytest tests/automation/test_selenium_web.py` runs browser checks after setting the local Supabase URL, publishable key, and dedicated test-account credentials.
- `python -m pytest tests/automation/test_appium_mobile.py` runs Android checks when an emulator, Appium server, APK, and dedicated test-account credentials are available.

Do not report cloud, database, or device checks as passed unless they were run against the corresponding configured service or device. The GitHub Actions database and load workflows use isolated local Supabase instances; the remote shared project is not load-tested or modified by them.
