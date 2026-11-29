# Account and cross-device sync

The web and Expo clients use the same Supabase project. Authenticated profile and food-log changes are written locally first, uploaded while connected, and broadcast to the other signed-in clients through Supabase Realtime. Offline changes remain on-device and reconcile when connectivity returns. The server uses per-entry updates and timestamps; removed log entries are tombstoned so they stay removed on other devices.

Realtime minimizes delay while clients are connected; no networked system can guarantee zero latency or delivery during an outage. The clients show sync state and retry failed synchronization.

## Configure Supabase

1. Apply `supabase/migrations/20261127010000_account_sync.sql` to the project before enabling account sync. It creates the profile and food-entry tables, owner-scoped RLS policies, and Realtime publication entries.
2. Set the project URL and **publishable** key in `apps/web/.env.local` using `apps/web/.env.example`, and in `apps/mobile/.env` using `apps/mobile/.env.example`.
3. Configure Supabase Auth email redirects for the web origin and `nutryza://auth/callback`. Restart both dev servers after environment changes.
4. Never put a Supabase `service_role` key in either client. Client access is constrained by authenticated-user RLS.

On the first sign-in, existing local data is merged into the account. Later log entries merge by ID and use the latest update timestamp; the cloud profile is authoritative unless the device has a newer pending local profile edit. A device records which account owns its local cache and will not upload one account's cache into another account. Switching users first hides the previous account's local data while the new account is loaded.

Nutrition profile and food-log data are synced. Catalogue data remains bundled and offline. Unsigned users continue to use local storage.

## Validation

- `npm test` and `npm run typecheck` cover deterministic nutrition logic, entry merge behavior, tombstones, and local-cache account isolation.
- `supabase test db` runs the RLS and Realtime publication checks in `supabase/tests/nutryza_rls.sql`.
- `k6 run tests/load/account-sync.k6.js` exercises authenticated, read-only profile and entry endpoints. It requires a dedicated test account and caps the run at 50 virtual users. Remote runs require explicit `K6_ALLOW_REMOTE=true`.

- `npm run test:selenium` runs 300 distinct food-catalogue search, detail, and calorie checks in headless Chrome. Selenium Manager obtains a matching ChromeDriver if needed.
- `npm run mobile:build` builds and installs the Android app on a connected emulator/device. Run `npm run appium:setup` once, start Appium with `npx appium`, then run `npm run test:appium` for 300 distinct native food-catalogue search, detail, and calorie checks.
- Selenium and Appium checks cover those 300 catalogue cases; they are not 300 unrelated feature scenarios. A live k6 run still needs an authorized Supabase project and dedicated test account. The RLS SQL checks need Supabase CLI and a Docker-backed local Supabase stack. Do not treat either cloud/database check as passed until it executes against that configured system.
