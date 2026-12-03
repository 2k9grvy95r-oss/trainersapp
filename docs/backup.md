# Back-up and restore

Every night at 02:45 UTC the workflow **Back-up database** (`.github/workflows/backup.yml`)
dumps the schemas `public`, `auth` and `vault` with `pg_dump` (PostgreSQL 17 client), encrypts
the dump with GPG (AES-256) and stores it for 30 days as an artifact of that run.

The passphrase is the `BACKUP_PASSPHRASE` repository secret, or, if that is not set, the value of
`SUPABASE_DB_URL`.

## Restore

1. GitHub → Actions → **Back-up database** → pick the run of the day you want → download the
   artifact `trainersapp-backup-YYYY-MM-DD` and unzip it.
2. Decrypt:
   `gpg --decrypt -o db.dump trainersapp-YYYY-MM-DD.dump.gpg` (enter the passphrase).
3. Restore into an **empty** Supabase project (or a test project first):
   `pg_restore --no-owner --no-privileges --clean --if-exists -d "<database url>" db.dump`
4. Run the workflow **Database bijwerken** so policies and functions match the current code.

Restoring over the live database replaces its data: only do that after a decision, and preferably
try it on a test project first.

Supabase Pro also keeps its own daily backups (7 days) in the dashboard.
