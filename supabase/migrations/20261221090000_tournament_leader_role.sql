-- Tournament program (Nico, 2026-12-21): a club gives the role "tornooileider" to who runs its tournaments.
-- In its own migration: a new enum value can only be used after this transaction is committed.
alter type public.app_role add value if not exists 'tournament_leader';
