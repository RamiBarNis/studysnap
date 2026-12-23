-- One homework catalogue for every signed-in student. Personal progress stays in
-- studybrain_workspace. Only users listed in studybrain_admins can publish.
create table public.studybrain_admins (
 user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.studybrain_admins enable row level security;
revoke all on public.studybrain_admins from public, anon, authenticated;
grant select on public.studybrain_admins to authenticated;
create policy studybrain_admins_self on public.studybrain_admins for select to authenticated
using ((select auth.uid()) = user_id);

create table public.studybrain_assignments (
 id text primary key check (id ~ '^lamda:(assign|vpl):[0-9]+$'),
 course text not null check (length(btrim(course)) between 1 and 200),
 title text not null check (length(btrim(title)) between 1 and 300),
 due_date date,
 due_text text not null default '' check (length(due_text) <= 200),
 url text not null,
 instructions text not null default '' check (length(instructions) <= 2000),
 exercises jsonb not null default '[]'::jsonb
  check (jsonb_typeof(exercises) = 'array' and octet_length(exercises::text) <= 60000),
 withdrawn boolean not null default false,
 updated_at timestamptz not null default now(),
 -- The link always matches the ID, so a row can only lead to that Lamda assignment.
 constraint studybrain_assignments_url check
  (url = 'https://lemida.biu.ac.il/mod/' || split_part(id, ':', 2) || '/view.php?id=' || split_part(id, ':', 3))
);
alter table public.studybrain_assignments enable row level security;
revoke all on public.studybrain_assignments from public, anon, authenticated;
grant select, insert, update on public.studybrain_assignments to authenticated;
create policy studybrain_assignments_read on public.studybrain_assignments for select to authenticated using (true);
create policy studybrain_assignments_insert on public.studybrain_assignments for insert to authenticated
with check (exists (select 1 from public.studybrain_admins a where a.user_id = (select auth.uid())));
create policy studybrain_assignments_update on public.studybrain_assignments for update to authenticated
using (exists (select 1 from public.studybrain_admins a where a.user_id = (select auth.uid())))
with check (exists (select 1 from public.studybrain_admins a where a.user_id = (select auth.uid())));

create function public.studybrain_touch_assignment() returns trigger language plpgsql set search_path = '' as $$
begin
 new.updated_at := now();
 return new;
end $$;
revoke all on function public.studybrain_touch_assignment() from public, anon, authenticated;
create trigger studybrain_assignments_touch before insert or update on public.studybrain_assignments
for each row execute function public.studybrain_touch_assignment();
