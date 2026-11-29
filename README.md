# Nutryza

Run npm ci and npm run dev for the web app, or npm run mobile for Expo. Use Node 24. Account configuration and conflict resolution are documented in [Account sync](docs/account-sync.md).

Run python scripts/import_food.py --download and npm run mobile:data to rebuild both catalogues. Archive URLs and hashes are retained in data/inventory.json. Foundation Foods includes only published foundation_food records. Sampling and acquisition rows remain in the raw archive.

Run npm test, npm run typecheck and npm run build for local verification. Browser and Android automation use npm run test:selenium and npm run test:appium. These suites repeat catalogue checks across foods. Coverage across 300 distinct workflows per platform is outstanding. Mobile currently uses AsyncStorage. Qualified clinical review, SQLite migration, iOS execution, full security checks and load verification remain outstanding.
