-- Cup matches (Beker van Vlaanderen, Beker Limburg, Lotto Cup) and the leisure competition
-- ("Vrijetijd") are played by three players without the index rules C.22. TabT lists them as men's
-- divisions, with their own week numbers and the same team names, so they got four places and
-- wrong warnings. They are now kinds of competition of their own.
create or replace function public.interclub_category(p_division text) returns text
language sql immutable as $$
  select case
    when p_division ~* '\m(beker|coupe|cup|pokal)\M' then 'cup'
    when p_division ~* '(vrije\s?tijd|loisir|freizeit|recrea)' then 'leisure'
    when p_division ~* '(veteran|v[ée]t[ée]ran|senioren)[^-]*$' then 'veterans'
    when p_division ~* '(jeugd|jeune|jugend|-\s?19|junior|cadet|kadet|miniem|minime|benjamin)[^-]*$' then 'youth'
    when p_division ~* '(dames|damen|femmes)[^-]*$' then 'women'
    else 'men' end
$$;

-- A team that also plays the cup is taken over with its normal division, not with the cup.
create or replace function public.interclub_tabt_teams(p_club uuid) returns table (name text, division text)
language sql stable security definer set search_path = public as $$
  select distinct on (lower(public.event_our_team(e))) public.event_our_team(e), e.division
  from public.event e
  where e.club_id = p_club and e.kind = 'interclub' and public.event_our_team(e) is not null
    and e.date > public.brussels_today() - 300 and public.can_manage_interclub(p_club)
  order by lower(public.event_our_team(e)), public.interclub_category(e.division) = 'cup', e.date desc
$$;

-- Teams taken over with a cup division before this change get their normal division.
update public.interclub_team t set division = x.division
from (
  select distinct on (e.club_id, lower(public.event_our_team(e))) e.club_id, lower(public.event_our_team(e)) as name, e.division
  from public.event e
  where e.kind = 'interclub' and e.division is not null and public.interclub_category(e.division) <> 'cup'
    and e.club_id in (select c.club_id from public.interclub_team c where public.interclub_category(c.division) = 'cup')
  order by e.club_id, lower(public.event_our_team(e)), e.date desc
) x
where public.interclub_category(t.division) = 'cup' and x.club_id = t.club_id and x.name = lower(t.name);

notify pgrst, 'reload schema';
