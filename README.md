# Nutryza

Nutryza is a nutrition planning and food logging app with web and Expo clients. A Supabase account is required for personal features; profile, food-log, favourites, and saved-plan data are stored in Supabase. The food catalogue is bundled with the apps. See [Supabase accounts and data](docs/account-sync.md) for configuration and migrations.

## Development

- Run `npm ci`, then `npm run dev` for the web app or `npm run mobile` for Expo. Use Node 24.
- Configure the Supabase project URL and publishable key using the web and mobile `.env.example` files.
- Run `python scripts/import_food.py --download` and `npm run mobile:data` to rebuild both catalogues. Archive URLs and hashes are retained in `data/inventory.json`.
- Run `npm test`, `npm run typecheck`, and `npm run build` for local verification.

## GitHub Actions QA

The four QA workflows are independent and each produces its own job summary and downloadable artifact. No run depends on another workflow and no combined report is created.

| Workflow | Scope | Individual artifacts |
| --- | --- | --- |
| `Selenium Web Application Testing` (`selenium-tests.yml`) | Python/pytest UI checks in headless Chrome against an isolated local Supabase stack | `selenium-test-report.xlsx`, PNG graphs, screenshots, browser logs |
| `Appium Android Mobile Application Testing` (`appium-tests.yml`) | Python/pytest Android checks on an emulator against an isolated local Supabase stack | `appium-test-report.xlsx`, PNG graphs, screenshots, emulator crash log |
| `DevSecOps and Security Testing` (`devsecops.yml`) | Semgrep, Bandit, npm/pip dependency audits, Gitleaks, ZAP baseline, local Supabase RLS tests, mobile configuration review | `devsecops-security-report.xlsx`, PNG graphs, scanner evidence |
| `Performance and Load Testing` (`performance-tests.yml`) | Read-only k6 profiles against an isolated local Supabase stack | `performance-load-test-report.xlsx`, PNG graphs, k6 metrics |

Use `Nutryza QA Launcher` to dispatch all four workflows in parallel, or run any workflow individually from the Actions tab. Reports are uploaded as run-specific artifacts and also summarized in each workflow's own run. The performance workflow supports smoke, load (100 VUs held for at least one minute), stress, spike, and endurance profiles. It does not target a remote or production database.

Selenium and Appium exercise 300 catalogue records as separate data cases. That repeated catalogue flow is not counted as 300 distinct feature scenarios; each workbook reports both case executions and distinct scenario families so coverage is not overstated. Appium feature tests require the isolated test account created by the workflow and will be reported as blocked if the emulator or required setup is unavailable.

The workflows start a temporary local Supabase stack and create a disposable test user; they do not need repository secrets and do not touch the shared Supabase project. App configuration still uses the local variables described in [Supabase accounts and data](docs/account-sync.md). Download each workbook from its own completed run's Artifacts section.
