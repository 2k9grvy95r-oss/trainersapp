-- Interclub on one screen (Nico, 2026-12-04): the coach gives one overall score per match
-- with one tap; technique, tactics, ... stay optional on the match page.
alter type public.match_aspect add value if not exists 'overall' before 'technique';
