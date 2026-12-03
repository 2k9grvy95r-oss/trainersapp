-- Reference data: federation structure, current season, the 60-minute template,
-- rating criteria, themes and the storage bucket for drawings.

insert into public.federation (code, name) values ('KBTT', 'Koninklijke Belgische Tafeltennisbond');

insert into public.wing (federation_id, code, name, default_locale)
select f.id, w.code, w.name, w.locale::public.app_locale
from public.federation f,
  (values ('VTTL', 'Vlaamse Tafeltennisliga', 'nl'),
          ('AFTT', 'Association Francophone de Tennis de Table', 'fr')) as w(code, name, locale)
where f.code = 'KBTT';

insert into public.province (wing_id, code, name)
select w.id, p.code, p.name
from public.wing w
join (values
  ('VTTL', 'ANT', 'Antwerpen'),
  ('VTTL', 'LIM', 'Limburg'),
  ('VTTL', 'OVL', 'Oost-Vlaanderen'),
  ('VTTL', 'WVL', 'West-Vlaanderen'),
  ('VTTL', 'VBR', 'Vlaams-Brabant & Brussel'),
  ('AFTT', 'HAI', 'Hainaut'),
  ('AFTT', 'LIE', 'Liège'),
  ('AFTT', 'NAM', 'Namur'),
  ('AFTT', 'LUX', 'Luxembourg'),
  ('AFTT', 'BBW', 'Brabant wallon & Bruxelles')
) as p(wing, code, name) on p.wing = w.code;

insert into public.season (name, starts_on, ends_on, is_current)
values ('2026-2027', '2026-07-01', '2027-06-30', true);

-- Trainer sheet "training van 60 minuten"
insert into public.template (code, name, duration_min) values ('default_60', '60 minuten', 60);

insert into public.template_block
  (template_id, position, name_nl, name_fr, name_en, description_nl, start_min, end_min, suggested_card_type, card_from, card_to)
select t.id, b.position, b.name_nl, b.name_fr, b.name_en, b.description_nl, b.start_min, b.end_min,
       b.card_type::public.card_type, b.card_from, b.card_to
from public.template t
join (values
  (1, 'Algemene opwarming', 'Échauffement général', 'General warm-up',
      'Rustig inlopen met wisselende tempo''s en loopvormen, gewrichten mobiliseren, dynamisch rekken, losschudden. Bij jeugd: tikspel.',
      0, 6, 'warmup', null::int, null::int),
  (2, 'Inspelen aan tafel', 'Mise en jeu à la table', 'Warm-up at the table',
      'Eenvoudige controle-oefeningen, enkelvoudig en regelmatig, rustig tempo. VH–VH, dan RH–RH.',
      6, 12, 'control', 1, 131),
  (3, 'Controle-oefening', 'Exercice de contrôle', 'Control exercise',
      'Techniek aanleren of vastzetten met volle concentratie. Start elke reeks met een opslag. Uitvoering ○, < of Δ.',
      12, 24, 'control', 1, 131),
  (4, 'Voetenwerk', 'Jeu de jambes', 'Footwork',
      'Verplaatsing met de juiste slag per speltype (variatie a–d). Na 3–4 min wisselen A/B.',
      24, 36, 'footwork', 133, 302),
  (5, 'Tactisch / opslag-return', 'Tactique / service-remise', 'Tactics / serve-return',
      'Opslag + derde bal, of alternatief-oefening op wedstrijdtempo.',
      36, 46, 'tactical', 303, 609),
  (6, 'Wedstrijdvorm', 'Forme de match', 'Match play',
      'Vrij spel of sets met opdracht (bv. elke rally beginnen met de geoefende opslag; tellen tot 7).',
      46, 54, null, null, null),
  (7, 'Afsluiting', 'Retour au calme', 'Cool-down',
      'Uitspelen op rustig tempo, uitlopen, lichte stretching. Kort nabespreken en oefennummers noteren.',
      54, 60, null, null, null)
) as b(position, name_nl, name_fr, name_en, description_nl, start_min, end_min, card_type, card_from, card_to) on true
where t.code = 'default_60';

-- Default criteria (national list; a wing can add its own rows)
insert into public.criterion (aspect, code, name_nl, name_fr, name_en, position) values
  ('physical', 'speed', 'Snelheid', 'Vitesse', 'Speed', 1),
  ('physical', 'strength', 'Kracht', 'Force', 'Strength', 2),
  ('physical', 'endurance', 'Uithouding', 'Endurance', 'Endurance', 3),
  ('physical', 'flexibility', 'Lenigheid', 'Souplesse', 'Flexibility', 4),
  ('physical', 'coordination', 'Coördinatie', 'Coordination', 'Coordination', 5),
  ('mental', 'concentration', 'Concentratie', 'Concentration', 'Concentration', 1),
  ('mental', 'motivation', 'Motivatie', 'Motivation', 'Motivation', 2),
  ('mental', 'resilience', 'Weerbaarheid', 'Résilience', 'Resilience', 3),
  ('mental', 'match_mentality', 'Wedstrijdmentaliteit', 'Mentalité de match', 'Match mentality', 4),
  ('behaviour', 'effort', 'Inzet', 'Engagement', 'Effort', 1),
  ('behaviour', 'punctuality', 'Stiptheid', 'Ponctualité', 'Punctuality', 2),
  ('behaviour', 'respect', 'Respect', 'Respect', 'Respect', 3),
  ('behaviour', 'team_spirit', 'Teamgeest', 'Esprit d''équipe', 'Team spirit', 4),
  ('behaviour', 'coachability', 'Coachbaarheid', 'Réceptivité au coaching', 'Coachability', 5);

insert into public.theme (code, name_nl, name_fr, name_en) values
  ('serve_return', 'Opslag-return', 'Service-remise', 'Serve and return'),
  ('third_ball', 'Derde bal', 'Troisième balle', 'Third ball'),
  ('footwork', 'Voetenwerk', 'Jeu de jambes', 'Footwork'),
  ('topspin', 'Topspin', 'Topspin', 'Topspin'),
  ('block', 'Block', 'Bloc', 'Block'),
  ('push', 'Push / snijden', 'Poussette', 'Push'),
  ('flip', 'Flip', 'Flip', 'Flick'),
  ('defense', 'Verdediging', 'Défense', 'Defence'),
  ('consistency', 'Regelmaat', 'Régularité', 'Consistency'),
  ('match_play', 'Wedstrijdvorm', 'Forme de match', 'Match play');

-- Drawings: public bucket (decided: book drawings may be public). Only admins write.
insert into storage.buckets (id, name, public) values ('drawings', 'drawings', true)
on conflict (id) do nothing;

create policy drawings_read on storage.objects for select using (bucket_id = 'drawings');
create policy drawings_admin_write on storage.objects for all to authenticated
  using (bucket_id = 'drawings' and public.is_admin())
  with check (bucket_id = 'drawings' and public.is_admin());
