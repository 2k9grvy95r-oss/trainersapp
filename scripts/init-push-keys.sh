#!/usr/bin/env bash
# Makes the web push key pair once (the database cannot make it itself) and stores it:
# public key in app_setting, private key in Supabase Vault. Does nothing when keys exist.
# Usage: SUPABASE_DB_URL=postgresql://... scripts/init-push-keys.sh
set -euo pipefail
read -r PUB PRIV < <(node -e '
const { generateKeyPairSync } = require("crypto");
const k = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const pub = k.publicKey.export({ format: "jwk" });
const priv = k.privateKey.export({ format: "jwk" });
const b = (s) => Buffer.from(s, "base64url");
console.log(Buffer.concat([Buffer.from([4]), b(pub.x), b(pub.y)]).toString("base64url"), priv.d);
')
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -qtA -v pub="$PUB" -v priv="$PRIV" <<'SQL'
select case when public.init_vapid_keys(:'pub', :'priv') then 'push keys made' else 'push keys already there' end;
SQL
