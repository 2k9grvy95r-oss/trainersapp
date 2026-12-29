#!/usr/bin/env bash
# Apply all migrations to a fresh PostgreSQL database, import the exercises
# and run the access tests.
#   DATABASE_URL=postgresql://postgres:postgres@localhost:5432/postgres supabase/tests/run.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${DATABASE_URL:?set DATABASE_URL to an empty test database}"
PYTHON="${PYTHON:-python3}"
# The app counts days in Belgian time: without this, tests with current_date fail between midnight and 1 or 2 o'clock.
export PGTZ=Europe/Brussels

psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -f supabase/tests/supabase_stub.sql
for f in supabase/migrations/*.sql; do
  echo "migrate: $f"
  psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -f "$f"
done
"$PYTHON" -I scripts/import/import_exercises.py data/oefenkaarten.xlsx --out build/import --database-url "$DATABASE_URL"
# Every card of the book has a French and an English text (dry run: the tests expect no translations).
"$PYTHON" -I scripts/translate/translate_by_phrases.py --database-url "$DATABASE_URL" --dry-run --strict
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/access_test.sql
"$PYTHON" -I scripts/translations/sync_translations.py --database-url "$DATABASE_URL"
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/translations_test.sql
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/usage_test.sql
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/holidays_test.sql
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/profile_visibility_test.sql
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/tactic_board_test.sql
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/volunteers_test.sql
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/club_board_test.sql
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/small_improvements_test.sql
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/training_players_test.sql
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/competition_extras_test.sql
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/club_extras_test.sql
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/technique_video_test.sql
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/tournament_test.sql
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/function_access_test.sql
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/hats_test.sql
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/tournament_helpers_test.sql
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/federation_rules_test.sql
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/club_year_test.sql
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/open_club_test.sql
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/club_link_test.sql
psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 -o /dev/null -f supabase/tests/speed_test.sql
