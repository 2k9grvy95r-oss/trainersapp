"""Checks why notification e-mail does not arrive (Actions > "Meldingen controleren").

Reads the settings from the database, shows what the last test notifications did and what the
app answered, then logs in to the SMTP server with the same settings and sends one test mail to
the admins. Passwords are never printed.
"""
import os
import smtplib
import ssl
import sys
from email.message import EmailMessage

import psycopg

out = []


def say(line=""):
    print(line)
    out.append(line)


def mask(addr):
    if not addr or "@" not in addr:
        return addr or "-"
    name, dom = addr.split("@", 1)
    return f"{name[:2]}***@{dom}"


conn = psycopg.connect(os.environ["DATABASE_URL"], autocommit=True)
cur = conn.cursor()
cur.execute("select key, value from public.app_setting where key like 'smtp%' or key = 'site_url'")
s = dict(cur.fetchall())
cur.execute("select decrypted_secret from vault.decrypted_secrets where name = 'smtp_password'")
row = cur.fetchone()
password = row[0] if row else None

say("## Instellingen")
say(f"- site_url: {s.get('site_url')}")
say(f"- SMTP-server: {s.get('smtp_host')}")
say(f"- poort: {s.get('smtp_port')}")
say(f"- gebruiker: {mask(s.get('smtp_user'))}")
say(f"- afzender: {mask(s.get('smtp_from'))}")
say(f"- wachtwoord bewaard: {'ja' if password else 'NEE'}")

say("\n## Laatste testmeldingen")
cur.execute("""select n.created_at, n.sent_via, p.email from public.notification n join public.profile p on p.id = n.user_id
               where n.kind = 'test' order by n.created_at desc limit 5""")
for created, via, email in cur.fetchall():
    say(f"- {created:%Y-%m-%d %H:%M} UTC naar {mask(email)}: {via or '{} (nog niet verwerkt door de app)'}")

say("\n## Antwoorden van de app op /api/notify (pg_net)")
try:
    cur.execute("""select created, status_code, left(coalesce(content, error_msg, ''), 200), timed_out
                   from net._http_response order by created desc limit 5""")
    for created, code, body, timed_out in cur.fetchall():
        say(f"- {created:%Y-%m-%d %H:%M} status {code} {'TIMEOUT ' if timed_out else ''}{body}")
except Exception as e:  # noqa: BLE001
    say(f"- niet leesbaar: {e}")

say("\n## Fouten in de app (laatste 3 dagen)")
cur.execute("""select day, source, path, count, left(message, 300) from public.app_error
               where day >= current_date - 2 order by last_at desc limit 30""")
for day, source, path, count, message in cur.fetchall():
    say(f"- {day} {source} {path or '-'} x{count}: {message}")

say("\n## SMTP-test")
host, port = s.get("smtp_host"), int(s.get("smtp_port") or 465)
user = s.get("smtp_user") or s.get("smtp_from")
sender = s.get("smtp_from") or user
cur.execute("select email from public.profile where is_admin and email is not null")
admins = [r[0] for r in cur.fetchall()]
ok = False
if not host or not password:
    say("- overgeslagen: SMTP-server of wachtwoord ontbreekt")
else:
    try:
        ctx = ssl.create_default_context()
        if port == 465:
            smtp = smtplib.SMTP_SSL(host, port, timeout=20, context=ctx)
        else:
            smtp = smtplib.SMTP(host, port, timeout=20)
            smtp.ehlo()
            smtp.starttls(context=ctx)
            smtp.ehlo()
        say("- verbinding: ok")
        smtp.login(user, password)
        say("- inloggen: ok")
        msg = EmailMessage()
        msg["From"] = f"Tafeltennis App <{sender}>"
        msg["To"] = ", ".join(admins)
        msg["Subject"] = "Tafeltennis App: testmail"
        msg.set_content("Deze testmail komt van de controle 'Meldingen controleren'. De e-mailinstellingen werken.")
        refused = smtp.send_message(msg)
        smtp.quit()
        say(f"- testmail verstuurd naar {', '.join(mask(a) for a in admins)}" + (f" (geweigerd: {refused})" if refused else ""))
        ok = True
    except Exception as e:  # noqa: BLE001
        text = str(e).replace(password, "***") if password else str(e)
        say(f"- FOUT: {type(e).__name__}: {text}")

summary = os.environ.get("GITHUB_STEP_SUMMARY")
if summary:
    with open(summary, "a") as f:
        f.write("\n".join(out) + "\n")
sys.exit(0 if ok else 1)
