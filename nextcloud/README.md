# Club-app voor Nextcloud

`ttcclub` is de app voor de Nextcloud van een club (Nextcloud 35, PHP 8.2 of hoger). Ze bewaart een eigen
exemplaar van de clubgegevens en houdt dat in twee richtingen gelijk met de Tafeltennis App.

- De app praat alleen met `/api/link/v1/*`. Die tussenlaag staat in `supabase/migrations/20261229130000_club_link.sql`
  en wordt bewaakt door `supabase/tests/club_link_test.sql`. Wijzigt de databank, pas dan de functies `link_v1_*` aan,
  niet de test.
- Installeren: map `ttcclub` in de map `apps` van Nextcloud zetten en inschakelen bij Apps.
- Verbinden: in de Tafeltennis App bij Club, Koppeling met Nextcloud een sleutel maken en die in Nextcloud ingeven
  bij Club, Koppeling.
- Bijwerken: de map `ttcclub` vervangen door de nieuwe en daarna Nextcloud openen als beheerder; die vraagt om bij te
  werken (of `occ upgrade`).
- Gekoppeld: materiaal, sponsors met hun afspraken, vergaderingen met agendapunten en aanwezigheden, acties en de
  jaarkalender (`supabase/migrations/20261229150000_club_link_board.sql`). Onderdelen die bij een ander horen, volgen de
  instellingen en rechten daarvan.
- Ook gekoppeld: activiteiten en evenementen met tijdsblokken, taken, aantallen, helpers en draaiboek
  (`supabase/migrations/20261229170000_club_link_events.sql`). Helpers zijn alleen te bekijken; een evenement wissen,
  helpers inschrijven, oproepen en bestellingen gebeuren in de app.
- En de boekhouding (categorieën, begroting, dagboek, bankafschriften, onkostennota's, kassatellingen, beginsaldo) en
  de maaltijdbestellingen (`supabase/migrations/20261229190000_club_link_money.sql` en `..._210000_club_link_lead.sql`).
  Een betaald lidgeld staat in het dagboek zonder naam.
- En de leden, ouders en voogden, en lidgelden (`..._230000_club_link_members.sql`). Een lid wissen is een wissing volgens de
  privacyregels: hier meteen en zonder prullenbak, in de app na 30 dagen. Leden met een federatienummer volgen elke nacht de
  federatie.
- De ledenkaart (adres, telefoon, toestemmingen, ...) staat alleen in Nextcloud en gaat nooit naar de app: `lib/Service/Own.php`.
- Oud-leden staan daar ook: een eigen lijst met eigen rechten, zonder koppeling met de app.
- "Ledenlijst inlezen" (bij Leden) neemt een CSV over uit een vorige ledenlijst. Wie er al staat, wordt herkend en alleen
  aangevuld. Rijksregisternummer, identiteitskaart en bankrekening worden in de browser al weggelaten.
- "Dagboek inlezen" (bij Boekhouding) neemt boekingen over uit een vorige boekhouding: een CSV met de kolommen van "Dagboek
  voor Excel". Alles of niets, en dezelfde boekingen komen er geen tweede keer bij.
- Het jaarverslag (bij Boekhouding) volgt de opbouw van het vroegere Excel-blad: vaste posten (`REPORT` in `js/main.js`), overdracht en tegoeden.
  De tekst boven en onder het blad staat alleen in Nextcloud (`fin_report`).
- Rekeningen (bij Boekhouding): de app kent enkel "bank" en "kas". Nextcloud geeft die een naam en houdt andere rekeningen, zoals een
  spaarrekening, zelf bij met een eigen beginsaldo en eigen boekingen (`fin_account` en `fin_move`). Die gaan nooit naar de app.
- "Alleen in Nextcloud beheren" (bij Koppeling, voor de boekhouding en voor de leden): de app toont dan een verwijzing en haar databank
  weigert wijzigingen. Bestellingen, aanwezigheden, toestemmingen en het indienen van een nota gaan daar gewoon door. Zet je de koppeling uit
  of trek je de sleutel in, dan neemt de app het vanzelf over. Er wordt niets gewist.
- Een nieuw onderdeel: een rij in de tabel `link_part`, de functies `link_v1_<onderdeel>_*` en een trigger op de tabel.
- Vormgeving: clubkleuren en het lettertype Archivo voor titels (`css/fonts`, SIL Open Font License). Donker thema en gsm volgen
  Nextcloud. Het startscherm haalt zijn cijfers uit de onderdelen die iemand mag zien.
- Dashboard: Club heeft een eigen vak op het startscherm van Nextcloud (`lib/Dashboard`, `lib/Service/Overview.php`, `js/widget.js`), met alleen
  wat iemand mag zien. Wie niets mag zien, krijgt het vak niet. Bij het bijwerken komt het één keer bij iedereen vooraan te staan
  (`lib/Migration/PlaceWidget.php`); wie het daarna weghaalt, houdt het weg. Het totaal van de rekeningen volgt `accountsOf()` in `js/main.js`.
- Afschrift inlezen (Boekhouding): CODA-bestanden of zips daarvan, ook van meer rekeningen tegelijk. `js/coda.js` leest ze in de browser, controleert de saldo's
  en stelt per verrichting een boeking voor op basis van wat eerder geboekt is. Pas na bevestiging boekt `POST /api/statement`, alles of niets per rekening.
  Afgehandelde verrichtingen staan in het onderdeel `fin_bank` (enkel in Nextcloud), zodat ze nooit twee keer komen.
- Zelfstandig (Koppeling, "Verder zonder de Tafeltennis App"): alle onderdelen worden dan van Nextcloud zelf (`Own::alone`) en `lib/Service/Books.php` doet wat de
  databank van de app deed: betaald lidgeld, kassatelling, nota en bankregel boeken, mededelingen maken en nakijken wat ingegeven wordt. Een boeking onthoudt in `source`
  waar ze vandaan komt; dat veld gaat nooit naar de browser. Het kan alleen als alles gelijk staat, en er is geen weg terug.
- Leden en ouders: `/apps/ttcclub/mijn` is een eigen pagina (`js/mine.js`), zonder account van Nextcloud. `Door.php` regelt wie binnen mag: een code hoort bij een
  e-mailadres op de ledenkaart of bij de ouders, of bij een lid zonder adres. Codes en toestellen staan enkel als hash in `ttcclub_door`, en bij elke vraag wordt opnieuw gekeken bij wie het adres hoort.
  `Mine.php` somt veld per veld op wat naar buiten gaat. Het bestuur maakt en stopt codes bij "Toegang leden". Bij de installatie staat dit uit.
- Inschrijven voor activiteiten: `activity_open` en `activity_signup`, enkel in Nextcloud. Als helper inschrijven kan pas als Club zelfstandig werkt.
- Sport (`lib/Service/SportParts.php`, `Sport.php`, `js/sport.js`): trainingen, competitie, opvolging en blessures, enkel in Nextcloud en uit na de installatie. Opvolging en
  blessures zijn `strict`: ook een beheerder ziet ze pas via een groep met rechten, en het logboek toont geen namen of inhoud. Een blessure vraagt toestemming van de speler of een ouder.
- Federatie (`lib/Service/Vttl.php`): met een clubnummer leest Club ploegen, kalender, uitslagen met partijen, stand en punten bij de webdienst van de VTTL (TabT, zonder account):
  op de momenten uit `VttlPlan.php` (per soort in te stellen bij Koppeling; tijdens een wedstrijd standaard elke 15 minuten), tot de uitslag is afgesloten (een club kan het blad partij per partij invullen). Kapitein, afspraken en opstelling van de club blijven daarbij staan. De federatie geeft geen
  punt-voor-punt stand; die telt de club zelf (`ic_live`, `js/score.js`). Voor tests: systeeminstelling `ttcclub_vttl_url`.
- Cijfers (`lib/Service/Figures.php`, `js/figures.js`): partijen van de leden bij de federatie, gekoppeld op aansluitingsnummer, bewaard in de eigen tabel `ttcclub_game` en stap voor stap opgehaald.
- Afwezig (`lib/Service/Away.php`, `js/away.js`): een dag of periode per lid, met vinkjes per soort (`KINDS`; een soort bijvoegen gebeurt daar) en dagen waarop het toch kan. Een apart antwoord bij een training of wedstrijd
  gaat altijd voor. Schrijven kan enkel via de pagina van het lid of `/api/more/away`, nooit rechtstreeks in het onderdeel.
- Chat (`lib/Service/Chat.php`, `js/chat.js`): een gesprek per trainingsgroep en ploeg (`g:`, `t:`), trainer met speler (`d:`) en volwassen leden onderling (`m:`). De deelnemers worden bij elke
  vraag opnieuw bepaald. Van wie jonger is dan 18 lezen de ouders altijd mee; zonder ouder met een e-mailadres is er geen gesprek met een trainer. Schrijfrecht op het onderdeel `chat` is meechatten als trainer,
  leesrecht is gemelde berichten opvolgen: die groep ziet alleen het gemelde bericht. Berichten verdwijnen na een jaar.
- Meldingen (`lib/Service/Notes.php`, `WebPush.php`, `js/mine-sw.js`): Web Push voor de toestellen van leden, versleuteld en ondertekend met een eigen sleutel (`push_key`); accounts krijgen een melding van Nextcloud.
  Enkel adressen van Apple, Google, Mozilla en Microsoft worden aanvaard. Op een iPhone moet de pagina op het beginscherm staan (iOS 16.4). Voor tests: systeeminstelling `ttcclub_push_url`.
- Leden doen zelf (`lib/Service/MoreParts.php`, `Claims`, `Orders`, `Calls`, `Lineup`, `Attest`; `js/more.js`, `js/lineup.js`, `js/mine-more.js`): onkostennota met foto, maaltijd bestellen, antwoorden op een
  oproep, vervoer naar een uitwedstrijd, opstelling bevestigen en attest van het lidgeld. Velden met `readonly` schrijft alleen de dienst die de regels kent. Een betaling gaat als gewone boeking in het dagboek (`Ledger`).
  Bestellen zonder aanmelden: `/apps/ttcclub/bestellen/<code>` per evenement; een jaar na het evenement zijn de bestellingen weg. Foto's en handtekening staan in de eigen gegevensmap van de app, niet bij iemands bestanden.
- Clubleven (`lib/Service/ClubParts.php`, `Shop`, `Ladder`, `Tour`, `Camps`, `Surveys`, `ClubRules`; `js/club.js`, `js/tour.js`, `js/mine-club.js`): shop, ladder, clubtornooien, stages en enquêtes, elk een onderdeel
  met eigen rechten, enkel in Nextcloud en uit na de installatie. Leden vinden ze op de pagina "Club" van `/mijn`.
  In de shop heeft elke combinatie (maat, dikte, kleur of eigen keuze) een eigen voorraad; `shop_move` onthoudt elke beweging. Bestellen haalt meteen van de voorraad, annuleren zet terug. Onder nul kan enkel bij een
  nabestelling. Betalen loopt via `Dues` en het dagboek, ook vanzelf bij het inlezen van een afschrift met de mededeling.
  Een anonieme enquête bewaart geen naam of tijdstip bij een antwoord; de resultaten verschijnen vanaf drie inzendingen.
- Vraag met keuzes in de chat: de kolom `poll` bij het bericht. Trainers, ouders en volwassen leden stellen ze in een groep of ploeg; iedereen in het gesprek ziet wie wat koos.
- Opstelling: een trainer zet een concept klaar, de spelers zien het na "Bekendmaken" (`ic_match.published`). De waarschuwingen komen uit de sterktelijst van de federatie en houden niemand tegen.
- Website: `/apps/ttcclub/public/activities` geeft zonder inloggen de komende activiteiten met het vinkje "Tonen op de openbare clubpagina"
  (`lib/Controller/PublicController.php`). Alleen de velden die daar opgesomd staan, gaan naar buiten. Het thema van de clubsite leest dit adres.
  Datums die in de app bij een herhaalde activiteit zijn overgeslagen, kent Nextcloud niet.
- Oefenbank (`lib/Service/Drills.php`, `js/drills.js`): de oefenkaarten en tekeningen zitten in `data/oefenkaarten.zip` (gemaakt met `scripts/import/pack_for_nextcloud.py`; verhoog dan `version` in `js/drills.js`) en zijn
  alleen te lezen. Eigen oefeningen van de club zijn gegevens van het onderdeel `drill`. De voorbereiding van een training staat bij de training (`program`) en is alleen voor trainers; wie een oudere versie bewaart, krijgt een melding.

The films of the exercises (`ttcclub/js/vendor/film.js` and `film3d.js`) are made by `film/build.mjs` out of the animation of the app.
