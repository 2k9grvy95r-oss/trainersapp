# Club-app voor Nextcloud

`ttcclub` is de app voor de Nextcloud van een club (Nextcloud 35, PHP 8.2 of hoger). Ze bewaart een eigen
exemplaar van de clubgegevens en houdt dat in twee richtingen gelijk met de Tafeltennis App.

- De app praat alleen met `/api/link/v1/*`. Die tussenlaag staat in `supabase/migrations/20261229130000_club_link.sql`
  en wordt bewaakt door `supabase/tests/club_link_test.sql`. Wijzigt de databank, pas dan de functies `link_v1_*` aan,
  niet de test.
- Installeren: map `ttcclub` in de map `apps` van Nextcloud zetten en inschakelen bij Apps.
- Verbinden: in de Tafeltennis App bij Club, Koppeling met Nextcloud een sleutel maken en die in Nextcloud ingeven
  bij Club, Koppeling.
- Voorlopig is alleen het onderdeel Materiaal gekoppeld (proef).
