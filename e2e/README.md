# Schermtests (G6)

Een robot doorloopt de belangrijkste schermen op een gsm-formaat: inloggen, startscherm,
training maken uit een sjabloon, oefenkaart kiezen, uitvoering (○ 6), afdrukken,
evalueren met sterren, groep met uitnodigingslink, leidraad, oefenkaart en admin.
Ze draaien bij elke pull request in GitHub (job `screens`) tegen een lokale Supabase,
nooit tegen de echte database.

Lokaal:

```bash
supabase start -x studio,imgproxy,edge-runtime,logflare,vector,supavisor,postgres-meta,mailpit
eval "$(supabase status -o env)"
python -I scripts/import/import_exercises.py data/oefenkaarten.xlsx --out build/import --database-url "$DB_URL"
SUPABASE_URL=$API_URL SUPABASE_SERVICE_ROLE_KEY=$SERVICE_ROLE_KEY node e2e/seed.mjs
npm run build && SUPABASE_URL=$API_URL SUPABASE_ANON_KEY=$ANON_KEY npx next start -p 3100 &
npx playwright test
```
