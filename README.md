# Trainersapp Tafeltennis

Web-app (installeerbaar op gsm) voor tafeltennistrainers van alle Belgische clubs:
oefenbank, trainingen van 60 minuten voorbereiden, aanwezigheid en beoordelingen.
Het productplan staat in het Claude-project "Trainers app".

**Testversie:** https://trainersapp-eight.vercel.app

**Stack:** Next.js (TypeScript, Tailwind) · Supabase (PostgreSQL, Auth, Storage) · next-intl (NL/FR/EN).
In de testfase draait de app op Vercel + Supabase (regio Frankfurt). Alles is verhuisbaar naar een
eigen server: de app bouwt als Docker-image, Supabase kan zelf gehost worden, alle instellingen
zijn omgevingsvariabelen en er worden geen Vercel-specifieke functies gebruikt.

## Mappen

| Map | Inhoud |
| --- | --- |
| `src/` | De web-app (App Router). Alle data loopt via Supabase als de ingelogde gebruiker, dus de rechten in de database gelden altijd. |
| `messages/` | Teksten van de interface in het Nederlands, Frans en Engels. |
| `supabase/migrations/` | Datamodel, rechten (row level security) en vaste gegevens (KBTT, VTTL/AFTT, provincies, sjabloon 60 minuten, criteria). |
| `supabase/tests/` | Test die alle migraties toepast, de oefeningen importeert en de rechten controleert. |
| `scripts/import/` | Import van `data/oefenkaarten.xlsx`: 608 kaarten + 940 varianten = 1.548 oefeningen, 608 tekeningen als WebP. |
| `data/` | Bronbestanden (Excel met oefenkaarten, trainersfiche). |

## Rechten in het kort

Rechten worden in de database zelf afgedwongen (`supabase/migrations/*_access.sql`):

- Structuur KBTT → vleugel (VTTL/AFTT) → provincie → club → groep. Rollen hangen aan één niveau.
- Clubverantwoordelijke, hoofdtrainer en coach zien alle spelers van hun club; een trainer ziet de spelers van zijn groepen.
- Technisch directeur, provinciale rollen, trainers van provinciale selecties en coaches van een andere club
  zien van een minderjarige enkel naam, club en klassement, tot een ouder de toegang goedkeurt.
- Blessures zijn enkel zichtbaar voor de speler, de ouders en de eigen trainers.
- Bij elke beoordeling en opmerking vinkt de trainer aan of speler en/of ouders ze zien; trainers zien ze altijd.
- Rapporten (spelersrapport, later groep/club/regio) lezen alles met de rechten van wie kijkt; bekijken en PDF komen in het auditlog.
- De gedeelde oefenbank is voor iedereen leesbaar; enkel de admin wijzigt ze. Trainers maken privéoefeningen.

## Opstarten (testfase)

1. **Supabase-project** (regio Frankfurt). Noteer in *Project Settings*: de project-URL, de anon/publishable key,
   de service role key, en bij *Connect* de connection string van de **Session pooler**.
2. **GitHub-secrets** (repository → Settings → Secrets and variables → Actions):
   `SUPABASE_DB_URL` (session pooler), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
3. **Database vullen:** Actions → *Database bijwerken* → *Run workflow*. Dat zet het datamodel klaar en importeert
   de oefenkaarten en tekeningen. Het rapport verschijnt in de samenvatting van de run.
4. **Vercel:** importeer de repository en zet de omgevingsvariabelen `SUPABASE_URL`, `SUPABASE_ANON_KEY` en
   `SITE_URL` (het adres van de app).
5. **Supabase Auth:** zet onder *Authentication → URL Configuration* de Site URL op het adres van de app en voeg
   `https://<adres>/auth/callback` toe aan de redirect-URL's. Voor e-mails via de eigen mailserver:
   *Authentication → SMTP Settings*.
6. **Eerste admin:** log één keer in op de app en start daarna Actions → *Admin aanmaken* (zonder e-mailadres maakt
   die de enige gebruiker admin; met een e-mailadres die gebruiker).
7. **Clubs:** de admin maakt via *Meer → Alle clubs* een club aan en voegt de clubverantwoordelijke toe met diens
   e-mailadres. De clubverantwoordelijke voegt zelf trainers, coaches, spelers en groepen toe. Wie nog geen account
   heeft, krijgt de rol zodra die voor het eerst inlogt met dat e-mailadres.

8. **TabT (optioneel):** Actions → *TabT inladen* haalt alle clubs van VTTL en AFTT op, met al hun spelers
   (naam, lidnummer, klassement). Dit draait ook elke nacht. Met de secrets `TABT_ACCOUNT` en `TABT_PASSWORD` (een TabT-account; of stel de login in de app in via Meer → Alle clubs → TabT-koppeling)
   komen er extra gegevens mee; geboortedata enkel met een account met beheerrechten.

## Lokaal ontwikkelen

```bash
npm install
cp .env.example .env.local   # vul SUPABASE_URL en SUPABASE_ANON_KEY in
npm run dev
```

Datamodel en rechten testen op een lege PostgreSQL 16:

```bash
pip install -r scripts/import/requirements.txt
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/postgres supabase/tests/run.sh
```

## Docker

```bash
cp .env.example .env
docker compose up --build    # app op http://localhost:3000
```
