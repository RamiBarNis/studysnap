-- Private files of all supported library types, isolated by authenticated owner.
insert into storage.buckets (id,name,public,file_size_limit)
values ('studybrain-files','studybrain-files',false,26214400)
on conflict (id) do nothing;
create policy studybrain_files_read on storage.objects for select to authenticated
using (bucket_id='studybrain-files' and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy studybrain_files_insert on storage.objects for insert to authenticated
with check (bucket_id='studybrain-files' and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy studybrain_files_delete on storage.objects for delete to authenticated
using (bucket_id='studybrain-files' and (storage.foldername(name))[1]=(select auth.uid())::text);
do $$ begin
 if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='studybrain_workspace') then
  alter publication supabase_realtime add table public.studybrain_workspace;
 end if;
end $$;
