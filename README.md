# Nutryza

Nutryza is a nutrition planning and food logging app with web and Expo clients. A Supabase account is required for personal features; profile, food-log, favourites, and saved-plan data are stored in Supabase. The food catalogue is bundled with the apps. See [Supabase accounts and data](docs/account-sync.md) for configuration and migrations.

## Development

- Run `npm ci`, then `npm run dev` for the web app or `npm run mobile` for Expo. Use Node 24.
- Configure the Supabase project URL and publishable key using the web and mobile `.env.example` files.
- Run `python scripts/import_food.py --download` and `npm run mobile:data` to rebuild both catalogues. Archive URLs and hashes are retained in `data/inventory.json`.
- Run `npm test`, `npm run typecheck`, and `npm run build` for local verification.

## GitHub Actions QA

The `Nutryza QA` workflow runs four independent jobs in parallel. There are no job dependencies; a failure in one suite does not prevent the others from running. Each job produces its own summary and downloadable artifacts.

| Job | Scope | Individual artifacts |
| --- | --- | --- |
| Selenium Web Tests | Python/pytest UI checks in headless Chrome against an isolated local Supabase stack | `selenium-test-report.xlsx`, PNG graphs, screenshots, browser logs |
| Appium Android Tests | Python/pytest Android checks on an emulator against an isolated local Supabase stack | `appium-test-report.xlsx`, PNG graphs, screenshots, emulator crash log |
| DevSecOps and Security Tests | Semgrep, Bandit, npm/pip dependency audits, Gitleaks, ZAP baseline, local Supabase RLS tests, mobile configuration review | `devsecops-security-report.xlsx`, PNG graphs, scanner evidence |
| Performance and Load Tests | Read-only k6 profiles against an isolated local Supabase stack | `performance-load-test-report.xlsx`, PNG graphs, k6 metrics |

Pushes to `main`, pull requests, the weekly schedule, and manual dispatch start the same QA workflow. Manual dispatch also lets you choose the performance profile: smoke, load (100 VUs held for at least one minute), stress, spike, or endurance. All four jobs still run independently on each dispatch. Reports are uploaded as run-specific artifacts and summarized in their respective job summaries. The performance job does not target a remote or production database.

Selenium and Appium exercise 300 catalogue records as separate data cases. That repeated catalogue flow is not counted as 300 distinct feature scenarios; each workbook reports both case executions and distinct scenario families so coverage is not overstated. Appium feature tests require the isolated test account created by the workflow and will be reported as blocked if the emulator or required setup is unavailable.

The four QA jobs start temporary local Supabase stacks and disposable test users; they do not need repository secrets and do not touch the shared Supabase project. Supabase migrations are handled separately by the manual `Supabase Migration Deployment` workflow. It runs only on `main`, verifies the configured project, previews changes, then applies pending migrations. It requires `SUPABASE_ACCESS_TOKEN` and `SUPABASE_DB_PASSWORD` as repository Actions secrets. Never put these credentials in source code or chat. App configuration still uses the variables described in [Supabase accounts and data](docs/account-sync.md). Download each workbook from its own completed run's Artifacts section.
