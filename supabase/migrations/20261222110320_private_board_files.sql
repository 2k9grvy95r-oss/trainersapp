-- Files that a wing or the federation uploads (board_document.storage_path) were in a public
-- bucket: anybody with the link could open them, even "board only" files. The bucket is now
-- private. A file can be opened only by who may read its document; the app hands out a link
-- that works for one minute (/club/documents/<id>).
update storage.buckets set public = false where id = 'regulations';

drop policy if exists regulations_read on storage.objects;
create policy regulations_read on storage.objects for select to authenticated
  using (bucket_id = 'regulations' and (
    -- The access rules of board_document apply inside this check.
    exists (select 1 from public.board_document d where d.storage_path = objects.name)
    -- The secretary/chair also reaches a file without a document (while adding or removing).
    or case when name ~ '^(wing|federation)/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/'
         then public.org_can_admin(split_part(name, '/', 1), split_part(name, '/', 2)::uuid)
         else false end));
create index if not exists board_document_storage_path_idx on public.board_document (storage_path) where storage_path is not null;
