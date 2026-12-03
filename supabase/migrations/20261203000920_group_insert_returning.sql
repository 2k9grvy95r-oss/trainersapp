-- Creating a group failed: the app reads the new group back in the same statement
-- (insert ... returning), and can_view_group() only sees rows that already exist.
-- Whoever may create the group may also read it, judged on the row's own columns.
drop policy group_select on public.training_group;
create policy group_select on public.training_group for select to authenticated using (
  public.can_create_group(club_id, province_id, wing_id) or public.can_view_group(id)
);
