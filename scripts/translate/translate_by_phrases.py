"""Translate the shared exercise cards from Dutch to French and English with fixed phrases.

The cards use a small set of strokes, directions and sentences, so a phrase list gives the same
term every time and costs nothing. A text with a word that is not in the list is not translated:
it is reported, and translate_exercises.py (Claude API) can still take that card.
Existing translations are kept (a trainer may have corrected them).

Usage (workflow "Oefeningen vertalen"):
  SUPABASE_DB_URL=... python -I translate_by_phrases.py [--dry-run] [--strict]
"""

from __future__ import annotations

import argparse
import os
import re
import sys

FIELDS = ["title", "instruction", "ball_paths_text", "repeat_from", "variation_text", "remarks"]

# Dutch | French | English. Longer phrases go first; a phrase only matches whole words.
PHRASES = """
vrij spel (punt uitspelen)|jeu libre (jouer le point)|free play (play out the point)
– (punt vrij uitspelen)|– (jouer le point librement)|– (play out the point freely)
Tactische oefening: Verdediging|Exercice tactique : défense|Tactical exercise: defence
Tactische oefening: Korte opslag|Exercice tactique : service court|Tactical exercise: short serve
Tactische oefening: Lange of korte opslag|Exercice tactique : service long ou court|Tactical exercise: long or short serve
Tactische oefening: Lange opslag met onder- of overspin|Exercice tactique : service long coupé ou lifté|Tactical exercise: long serve with backspin or topspin
Tactische oefening: Lange opslag|Exercice tactique : service long|Tactical exercise: long serve
Alternatieve oefening: na de opslag kiest B vrij een van de varianten|Variante de l'exercice : après le service, B choisit librement une des variantes|Alternative exercise: after the serve B freely chooses one of the variants
A moet daarop reageren.|A doit y réagir.|A has to react to it.
Alternatieve oefening: waar meerdere richtingen of slagen staan, kiest de speler vrij.|Variante de l'exercice : quand plusieurs directions ou coups sont indiqués, le joueur choisit librement.|Alternative exercise: where several directions or strokes are given, the player chooses freely.
Daarna wordt het punt vrij uitgespeeld.|Ensuite, le point se joue librement.|After that the point is played out freely.
terugslag op korte of lange opslag van B|retour sur service court ou long de B|return of a short or long serve by B
terugslag op korte opslag van B|retour sur service court de B|return of a short serve by B
terugslag op lange opslag van B|retour sur service long de B|return of a long serve by B
A serveert lang of kort|A sert long ou court|A serves long or short
A serveert kort|A sert court|A serves short
A serveert lang|A sert long|A serves long
Wedstrijdtraining (aanval en verdediging): spelvormen met aangepaste telling.|Entraînement de match (attaque et défense) : formes de jeu avec un comptage adapté.|Match training (attack and defence): games with an adapted way of scoring.
Opwarmingsprogramma vóór de training: eerst een loopgedeelte, dan een gymnastisch gedeelte, tot slot rustig uitlopen.|Programme d'échauffement avant l'entraînement : d'abord une partie course, puis une partie gymnastique, et enfin un retour au calme en trottinant.|Warm-up programme before training: first a running part, then a gymnastic part, and finally an easy cool-down jog.
Systeem:|Système :|System:
A speelt afwisselend in|A joue en alternance vers|A plays alternately to
A speelt vanuit VH in VH, vanuit midden in RH|A joue du CD vers le CD, du milieu vers le RV|A plays from FH to FH, from the middle to BH
A verdedigt naar de situatie met VH of RH|A défend en CD ou en RV selon la situation|A defends with FH or BH depending on the situation
afwisselend VH en RH aanspelen|jouer en alternance sur le CD et le RV|play alternately to FH and BH
B speelt onregelmatig in VH en midden; A met VH in VH|B joue irrégulièrement vers le CD et le milieu ; A en CD vers le CD|B plays irregularly to FH and middle; A with FH to FH
B speelt VHT ver in RH en VH|B joue un topspin CD long vers le RV et le CD|B plays a deep FH topspin to BH and FH
A speelt|A joue|A plays
lange push|poussette longue|long push
lange opslag|service long|long serve
korte opslag|service court|short serve
opslag|service|serve
onderspin|coupé|backspin
overspin|lifté|topspin
kort terugleggen|remise courte|short return
push|poussette|push
flip|flip|flick
rughand of voorhand topspin|topspin revers ou coup droit|backhand or forehand topspin
voorhand of rughand topspin|topspin coup droit ou revers|forehand or backhand topspin
rughand of voorhand contra|contre revers ou coup droit|backhand or forehand counter
voorhand of rughand contra|contre coup droit ou revers|forehand or backhand counter
rughand of voorhand snijden|poussette revers ou coup droit|backhand or forehand push
voorhand of rughand snijden|poussette coup droit ou revers|forehand or backhand push
rughand of voorhand block|bloc revers ou coup droit|backhand or forehand block
voorhand of rughand block|bloc coup droit ou revers|forehand or backhand block
rughand of voorhand flip|flip revers ou coup droit|backhand or forehand flick
voorhand of rughand flip|flip coup droit ou revers|forehand or backhand flick
rughand of voorhand smash|smash revers ou coup droit|backhand or forehand smash
voorhand of rughand smash|smash coup droit ou revers|forehand or backhand smash
rughand of voorhand verdediging|défense revers ou coup droit|backhand or forehand defence
voorhand of rughand verdediging|défense coup droit ou revers|forehand or backhand defence
rughand of voorhand stopbal|amorti revers ou coup droit|backhand or forehand drop shot
voorhand of rughand stopbal|amorti coup droit ou revers|forehand or backhand drop shot
rughand block afweer|bloc défensif revers|defensive backhand block
voorhand block afweer|bloc défensif coup droit|defensive forehand block
rughand topspin|topspin revers|backhand topspin
voorhand topspin|topspin coup droit|forehand topspin
rughand contra|contre revers|backhand counter
voorhand contra|contre coup droit|forehand counter
rughand snijden|poussette revers|backhand push
voorhand snijden|poussette coup droit|forehand push
rughand block|bloc revers|backhand block
voorhand block|bloc coup droit|forehand block
rughand flip|flip revers|backhand flick
voorhand flip|flip coup droit|forehand flick
rughand smash|smash revers|backhand smash
voorhand smash|smash coup droit|forehand smash
rughand verdediging|défense revers|backhand defence
voorhand verdediging|défense coup droit|forehand defence
rughand stopbal|amorti revers|backhand drop shot
voorhand stopbal|amorti coup droit|forehand drop shot
¾ tafel voorhand contra|contre coup droit sur ¾ de table|forehand counter over ¾ of the table
¾ tafel voorhand topspin|topspin coup droit sur ¾ de table|forehand topspin over ¾ of the table
vanaf balweg 3 alles topspin|à partir de la trajectoire 3, tout en topspin|from ball path 3 on, everything topspin
, dan met|, puis en|, then with
balweg|trajectoire|ball path
rughand|revers|backhand
voorhand|coup droit|forehand
VH van|CD de|FH of
RH van|RV de|BH of
midden A|milieu de A|middle of A
midden B|milieu de B|middle of B
midden|milieu|middle
VH|CD|FH
RH|RV|BH
kort|court|short
parallel|parallèle|down the line
diagonaal|diagonale|diagonal
Variant I:|Variante I :|Variant I:
Variant II:|Variante II :|Variant II:
Variant III:|Variante III :|Variant III:
topspin|topspin|topspin
of|ou|or
en|et|and
in|vers|to
1. Loopgedeelte|1. Partie course|1. Running part
2. Gymnastisch gedeelte|2. Partie gymnastique|2. Gymnastic part
3. Drie rondjes rustig uitlopen|3. Trois tours en trottinant pour finir|3. Three easy laps to cool down
– Inlopen|– Course d'échauffement|– Warm-up jog
– Achterwaarts lopen|– Courir en arrière|– Running backwards
– Losse huppelpas|– Pas chassés sautillés, souples|– Loose skipping
– Kruispas: zijwaarts lopen en de benen afwisselend voor en achter kruisen|– Pas croisés : courir de côté en croisant les jambes, tantôt devant, tantôt derrière|– Crossover steps: run sideways, crossing the legs alternately in front and behind
– Huppelestafette: a) op het linkerbeen, b) op het rechterbeen, c) met beide benen|– Relais à cloche-pied : a) sur la jambe gauche, b) sur la jambe droite, c) à pieds joints|– Hopping relay: a) on the left leg, b) on the right leg, c) with both legs
– Schouders draaien, voorwaarts en achterwaarts|– Rotations des épaules, vers l'avant et vers l'arrière|– Shoulder circles, forwards and backwards
– Rompcirkels: met armen en romp grote cirkels beschrijven|– Cercles du tronc : décrire de grands cercles avec les bras et le tronc|– Trunk circles: make big circles with arms and trunk
– Bankhouding (handen en knieën op de grond), dan de benen strekken; de handen blijven op de grond|– À quatre pattes (mains et genoux au sol), puis tendre les jambes ; les mains restent au sol|– On all fours (hands and knees on the floor), then stretch the legs; the hands stay on the floor
– Armen molenwieken: voorwaarts, achterwaarts en tegengesteld|– Moulinets des bras : vers l'avant, vers l'arrière et en sens opposés|– Arm windmills: forwards, backwards and in opposite directions
– Romp zijwaarts buigen naar links en rechts, met naveren|– Flexions latérales du tronc à gauche et à droite, avec ressort|– Side bends to the left and right, with a light bounce
– Grote spreidstand: gewicht naar links en rechts verplaatsen en de belaste knie buigen; het andere been blijft gestrekt|– Grand écart des jambes : déplacer le poids à gauche et à droite en pliant le genou d'appui ; l'autre jambe reste tendue|– Wide straddle: shift your weight left and right and bend the loaded knee; the other leg stays straight
– Handen op de rug vastpakken of aanraken (één arm over de schouder, de andere van onder)|– Se saisir ou se toucher les mains dans le dos (un bras par-dessus l'épaule, l'autre par en dessous)|– Hold or touch hands behind the back (one arm over the shoulder, the other from below)
– Inwerpbeweging: zo ver mogelijk uithalen|– Geste de rentrée en touche : armer le plus loin possible|– Throw-in movement: reach back as far as possible
– Uitvalspas voorwaarts, naveren|– Fente avant, avec ressort|– Forward lunge, with a light bounce
– Op de tenen staan, de romp naar voren laten vallen; de armen liggen op de rug|– Debout sur la pointe des pieds, laisser tomber le tronc vers l'avant ; les bras reposent sur le dos|– Stand on your toes and let the trunk fall forward; the arms rest on the back
a) Voorgiftspel: de zwakkere speler krijgt een puntenvoorsprong.|a) Jeu à handicap : le joueur le plus faible reçoit une avance de points.|a) Handicap game: the weaker player gets a points lead.
b) Keizerspel: rondes op tijd, opslag wisselt na elke bal; na de ronde schuift de winnaar een tafel naar links, de verliezer naar rechts.|b) Jeu de l'empereur : manches au temps, le service change après chaque balle ; après la manche, le gagnant avance d'une table à gauche, le perdant à droite.|b) King of the table: timed rounds, the serve changes after every ball; after the round the winner moves one table to the left, the loser to the right.
c) Volleybaltelling: alleen de serveerder kan punten maken; wint de ontvanger de rally, dan wisselt de opslag.|c) Comptage du volley : seul le serveur peut marquer ; si le receveur gagne l'échange, le service change.|c) Volleyball scoring: only the server can score; if the receiver wins the rally, the serve changes.
d) Zwemmen: A serveert en start op 17 punten; gewonnen punten tellen erbij, verloren punten eraf. Op 21 wint A de set, op 13 verliest hij.|d) Nager : A sert et commence à 17 points ; les points gagnés s'ajoutent, les points perdus se retirent. À 21, A gagne le set, à 13 il le perd.|d) Swimming: A serves and starts at 17 points; points won are added, points lost are taken off. At 21 A wins the game, at 13 A loses it.
e) Verkorte sets: start bij bv. 18:17 of 19:19.|e) Sets raccourcis : commencer par ex. à 18:17 ou 19:19.|e) Shortened games: start at e.g. 18:17 or 19:19.
f) Inhaaljacht: start bij 10:0 voor A; B krijgt dubbele punten per gewonnen rally.|f) Course-poursuite : commencer à 10:0 pour A ; B reçoit des points doubles par échange gagné.|f) Catching up: start at 10:0 for A; B gets double points for every rally won.
g) Snel scoren: de serveerder moet het punt maken uiterlijk met de 3e, 5e of 7e bal.|g) Marquer vite : le serveur doit faire le point au plus tard avec la 3e, 5e ou 7e balle.|g) Quick scoring: the server has to win the point with the 3rd, 5th or 7th ball at the latest.
h) Reeksen: zoals volleybaltelling; per 2 of 3 punten op rij krijg je één punt.|h) Séries : comme le comptage du volley ; 2 ou 3 points de suite donnent un point.|h) Series: like volleyball scoring; every 2 or 3 points in a row give you one point.
i) Verlengde sets: sets tot bv. 31 of 41 punten.|i) Sets prolongés : sets jusqu'à par ex. 31 ou 41 points.|i) Extended games: games to e.g. 31 or 41 points.
k) Tennis: spelen met tennistelling.|k) Tennis : jouer avec le comptage du tennis.|k) Tennis: play with tennis scoring.
l) Ploegspelen: wedstrijden volgens ploegsystemen (bv. Corbillon-Cup).|l) Jeux par équipes : matchs selon des systèmes par équipes (par ex. Corbillon-Cup).|l) Team games: matches according to team systems (e.g. Corbillon Cup).
m) Premiepunten: punt met opslag of 3e bal = 3 punten, met 5e bal = 2 punten, later = 1 punt.|m) Points bonus : point au service ou à la 3e balle = 3 points, à la 5e balle = 2 points, plus tard = 1 point.|m) Bonus points: point on the serve or 3rd ball = 3 points, on the 5th ball = 2 points, later = 1 point.
n) Premieslag: een vooraf gekozen slag (bv. voorhand topspin parallel) telt dubbel.|n) Coup bonus : un coup choisi à l'avance (par ex. topspin coup droit parallèle) compte double.|n) Bonus stroke: a stroke chosen beforehand (e.g. forehand topspin down the line) counts double.
o) Tafelwissel: ploeg A staat aan de rechterhelft van alle tafels en blijft staan; ploeg B schuift na een door de trainer bepaalde tijd een tafel op. De stand per tafel blijft behouden, er wordt tot 41 gespeeld; de ploeg met de meeste punten samen wint.|o) Changement de table : l'équipe A se place du côté droit de toutes les tables et y reste ; l'équipe B avance d'une table après un temps fixé par l'entraîneur. Le score par table est conservé, on joue jusqu'à 41 ; l'équipe avec le plus de points au total gagne.|o) Changing tables: team A stands at the right-hand side of all tables and stays there; team B moves up one table after a time set by the trainer. The score at each table is kept and games go to 41; the team with the most points in total wins.
B serveert; A (verdediger) speelt hier de even balwegen.|B sert ; A (défenseur) joue ici les trajectoires paires.|B serves; A (defender) plays the even ball paths here.
Bij balweg 4 vermeldt de kaart 'VHT 1-4' (voorhand topspin); vermoedelijk is voorhand verdedigen bedoeld.|À la trajectoire 4, la fiche indique 'VHT 1-4' (topspin coup droit) ; il s'agit sans doute d'une défense coup droit.|At ball path 4 the card says 'VHT 1-4' (forehand topspin); forehand defence is probably meant.
Titel op de kaart vermeldt 'kurzer Aufschlag', maar de tekening toont lange opslag.|Le titre de la fiche indique 'kurzer Aufschlag' (service court), mais le dessin montre un service long.|The title on the card says 'kurzer Aufschlag' (short serve), but the drawing shows a long serve.
Balweg 5 (stopbal) wordt volgens de kaart door B gespeeld.|Selon la fiche, la trajectoire 5 (amorti) est jouée par B.|According to the card, ball path 5 (drop shot) is played by B.
Balweg 5 wordt volgens de kaart door B gespeeld (stopbal of topspin) na de reeks.|Selon la fiche, la trajectoire 5 est jouée par B (amorti ou topspin) après la série.|According to the card, ball path 5 is played by B (drop shot or topspin) after the series.
Volgens de tekening speelt A ook balweg 4 (voorhand topspin of smash); de nummering op de kaart is hier niet eenduidig.|Selon le dessin, A joue aussi la trajectoire 4 (topspin ou smash coup droit) ; la numérotation de la fiche n'est pas claire ici.|According to the drawing A also plays ball path 4 (forehand topspin or smash); the numbering on the card is not clear here.
Kaart AP 1 uit het boek (Aufwärmprogramm), 2 bladen. Pictogrammen overgenomen van de originele kaart.|Fiche AP 1 du livre (Aufwärmprogramm), 2 feuilles. Pictogrammes repris de la fiche originale.|Card AP 1 from the book (Aufwärmprogramm), 2 sheets. Pictograms taken from the original card.
Bij balweg 2 staat geen slag op de kaart; topspin aangenomen.|Pour la trajectoire 2, la fiche n'indique pas de coup ; nous supposons un topspin.|The card gives no stroke for ball path 2; topspin is assumed.
Op de kaart staat bij I 'VHT' na de korte bal en bij II 'RHF' na de lange push; dit lijkt verwisseld.|Sur la fiche figurent 'VHT' en I après la balle courte et 'RHF' en II après la poussette longue ; cela semble inversé.|The card has 'VHT' at I after the short ball and 'RHF' at II after the long push; these seem to be swapped.
"""

TABLE = [line.split("|") for line in PHRASES.strip().splitlines()]
assert all(len(row) == 3 for row in TABLE), [row for row in TABLE if len(row) != 3]
BY_DUTCH = {row[0]: row[1:] for row in TABLE}
PATTERN = re.compile("|".join(r"(?<![^\W\d_])" + re.escape(p) + r"(?![^\W\d_])" for p in sorted(BY_DUTCH, key=len, reverse=True)))
# What may stay as it is: players, variants, letters of a list and codes with digits.
KEEP = re.compile(r"^(A|B|I|II|III|AP)$")


def translate(text: str, locale: str) -> tuple[str, list[str]]:
    """The translated text and the words that are not in the phrase list."""
    column = {"fr": 0, "en": 1}[locale]
    left = [w for w in re.findall(r"[^\W\d_]+", PATTERN.sub(" ", text)) if w.isalpha() and not KEEP.match(w)]
    out = PATTERN.sub(lambda m: BY_DUTCH[m.group(0)][column], text)
    if locale == "fr":
        # A colon has a space before it in French ("5 : topspin"), but not in a score (18:17).
        out = re.sub(r"(?<=[\w)])(:|;)(?=\s)", r" \1", out)
    return out, left


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--database-url", default=os.environ.get("SUPABASE_DB_URL"))
    parser.add_argument("--dry-run", action="store_true", help="translate, but store nothing")
    parser.add_argument("--strict", action="store_true", help="fail when a card cannot be translated completely (tests)")
    args = parser.parse_args()
    if not args.database_url:
        print("SUPABASE_DB_URL is missing", file=sys.stderr)
        return 2
    import psycopg

    unknown: dict[str, int] = {}
    skipped = 0
    with psycopg.connect(args.database_url) as conn, conn.cursor() as cur:
        for locale in ("fr", "en"):
            cur.execute(
                "select e.id, " + ", ".join(f"e.{f}" for f in FIELDS) + " from public.exercise e"
                " where e.owner_id is null and e.active and not exists"
                " (select 1 from public.exercise_translation t where t.exercise_id = e.id and t.locale = %s)",
                (locale,),
            )
            rows = []
            for exercise_id, *values in cur.fetchall():
                if not any(values):
                    continue
                done, missing = [], []
                for value in values:
                    text, left = translate(value, locale) if value else (value, [])
                    done.append(text)
                    missing += left
                if missing:
                    skipped += 1
                    for word in missing:
                        unknown[word] = unknown.get(word, 0) + 1
                    continue
                rows.append((exercise_id, locale, *done))
            print(f"{locale}: {len(rows)} cards translated")
            if rows and not args.dry_run:
                cur.executemany(
                    "insert into public.exercise_translation (exercise_id, locale, " + ", ".join(FIELDS) + ", status, updated_at) values (%s, %s, "
                    + ", ".join(["%s"] * len(FIELDS)) + ", 'machine', now()) on conflict (exercise_id, locale) do nothing",
                    rows,
                )
        conn.commit()
    if skipped:
        print(f"{skipped} not translated, words outside the list: " + ", ".join(sorted(unknown, key=lambda w: -unknown[w])[:40]))
    return 1 if skipped and args.strict else 0


if __name__ == "__main__":
    sys.exit(main())
