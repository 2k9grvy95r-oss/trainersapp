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
  Leden en lidgelden zijn niet gekoppeld: een betaald lidgeld staat in het dagboek zonder naam.
- "Dagboek inlezen" (bij Boekhouding) neemt boekingen over uit een vorige boekhouding: een CSV met de kolommen van "Dagboek
  voor Excel". Alles of niets, en dezelfde boekingen komen er geen tweede keer bij.
- "Alleen in Nextcloud beheren" (bij Koppeling, nu voor de boekhouding): de app toont dan een verwijzing en haar databank
  weigert wijzigingen. Lidgelden, bestellingen en het indienen van een nota gaan daar gewoon door. Zet je de koppeling uit
  of trek je de sleutel in, dan neemt de app het vanzelf over. Er wordt niets gewist.
- Een nieuw onderdeel: een rij in de tabel `link_part`, de functies `link_v1_<onderdeel>_*` en een trigger op de tabel.
