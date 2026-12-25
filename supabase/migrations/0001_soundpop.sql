-- SoundPop backend. Every rule about who can see or change what is enforced here, not in the browser.
create extension if not exists pgcrypto with schema extensions;
create table public.profiles (id uuid primary key references auth.users on delete cascade, email text, username text unique check (username ~ '^[a-z0-9_]{3,20}$'), name text not null default '' check (length(name) <= 80), created_at timestamptz not null default now());
create table public.projects (
  id uuid primary key, owner uuid not null default auth.uid() references auth.users on delete cascade, name text not null check (length(name) <= 200), description text not null default '', folder text,
  data jsonb not null, summary jsonb, rev int not null default 1, updated_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(), deleted_at timestamptz,
  constraint project_size check (pg_column_size(data) < 8000000));
create index on public.projects (owner, updated_at desc);
create table public.project_members (project_id uuid references public.projects on delete cascade, user_id uuid references public.profiles on delete cascade, role text not null default 'editor' check (role = 'editor'), added_at timestamptz not null default now(), primary key (project_id, user_id));
create index on public.project_members (user_id);
create table public.project_invites (project_id uuid references public.projects on delete cascade, email text not null check (email = lower(email) and email like '%_@_%'), invited_at timestamptz not null default now(), primary key (project_id, email));
create table public.project_versions (id uuid primary key default gen_random_uuid(), project_id uuid not null references public.projects on delete cascade, label text not null default '', data jsonb not null, created_by uuid default auth.uid(), created_at timestamptz not null default now());
create index on public.project_versions (project_id, created_at desc);
create table public.presets (id uuid primary key, owner uuid not null default auth.uid() references auth.users on delete cascade, name text not null check (length(name) <= 80), fav boolean not null default false, data jsonb not null check (pg_column_size(data) < 60000), updated_at timestamptz not null default now());
create index on public.presets (owner);
create table public.public_presets (id uuid primary key default gen_random_uuid(), owner uuid not null default auth.uid() references auth.users on delete cascade, author text not null default '' check (length(author) <= 40), name text not null check (length(name) between 1 and 60), tags text not null default '' check (length(tags) <= 200), data jsonb not null check (pg_column_size(data) < 60000), hidden boolean not null default false, created_at timestamptz not null default now());
create table public.preset_reports (preset uuid references public.public_presets on delete cascade, reporter uuid default auth.uid() references auth.users on delete cascade, created_at timestamptz not null default now(), primary key (preset, reporter));
create table public.shares (token text primary key check (length(token) >= 32), owner uuid not null default auth.uid() references auth.users on delete cascade, project_id uuid references public.projects on delete set null, title text not null check (length(title) <= 200), path text not null, created_at timestamptz not null default now());

-- helpers run as the table owner so policies never recurse
create function public.is_owner(p uuid) returns boolean language sql stable security definer set search_path = '' as $$ select exists (select 1 from public.projects where id = p and owner = auth.uid()) $$;
create function public.can_edit(p uuid) returns boolean language sql stable security definer set search_path = '' as $$ select public.is_owner(p) or exists (select 1 from public.project_members where project_id = p and user_id = auth.uid()) $$;
create function public.shares_project_with(u uuid) returns boolean language sql stable security definer set search_path = '' as $$ select exists (select 1 from public.project_members m join public.projects p on p.id = m.project_id where (m.user_id = u and public.can_edit(m.project_id)) or (p.owner = u and m.user_id = auth.uid())) $$;
create function public.safe_uuid(t text) returns uuid language plpgsql immutable set search_path = '' as $$ begin return t::uuid; exception when others then return null; end $$;

-- usernames: lower case, unique, and only ever changed through set_username
create function public.username_free(u text) returns boolean language sql stable security definer set search_path = '' as $$ select lower(trim(u)) ~ '^[a-z0-9_]{3,20}$' and lower(trim(u)) <> all (array['admin','administrator','soundpop','support','help','staff','moderator','official','system','root','null','undefined']) and not exists (select 1 from public.profiles where username = lower(trim(u))) $$;
create function public.set_username(u text) returns text language plpgsql security definer set search_path = '' as $$ declare n text := lower(trim(u)); begin
  if auth.uid() is null then raise exception 'Log in first'; end if;
  if n = (select username from public.profiles where id = auth.uid()) then return n; end if;
  if n is null or n !~ '^[a-z0-9_]{3,20}$' then raise exception 'Use 3 to 20 letters, numbers or underscores'; end if;
  if not public.username_free(n) then raise exception 'That username is taken'; end if;
  -- the username replaces the real name that Google sends
  begin update public.profiles set username = n, name = '' where id = auth.uid(); exception when unique_violation then raise exception 'That username is taken'; end;
  return n; end $$;
-- Logging in with a username: hands back the address only to someone who already knows the password, and slows down guessing.
create table public.login_tries (key text not null, at timestamptz not null default now()); create index on public.login_tries (key, at);
create function public.username_email(u text, pw text) returns text language plpgsql volatile security definer set search_path = '' as $$ declare n text := lower(trim(u)); hd json := nullif(current_setting('request.headers', true), '')::json; ip text := coalesce(hd->>'cf-connecting-ip', trim(split_part(hd->>'x-forwarded-for', ',', 1))); e text; h text; begin
  if n is null or pw is null or length(n) > 20 or length(pw) > 200 then return null; end if;
  delete from public.login_tries where at < now() - interval '15 minutes';
  if (select count(*) from public.login_tries where key = 'u:' || n) >= 10 or (select count(*) from public.login_tries where key = 'ip:' || ip) >= 40 then raise exception 'Too many attempts'; end if;
  select x.email, x.encrypted_password into e, h from public.profiles p join auth.users x on x.id = p.id where p.username = n;
  if h like '$2%' and extensions.crypt(pw, h) = h then delete from public.login_tries where key = 'u:' || n; return e; end if;
  insert into public.login_tries (key) values ('u:' || n); if ip <> '' then insert into public.login_tries (key) values ('ip:' || ip); end if; return null; end $$;

create function public.on_new_user() returns trigger language plpgsql security definer set search_path = '' as $$ declare u text := lower(trim(new.raw_user_meta_data->>'username')); begin
  if not coalesce(public.username_free(u), false) then u := null; end if;
  -- a name taken a moment earlier must not block the sign-up: the app asks for another one
  begin insert into public.profiles (id, email, username, name) values (new.id, lower(new.email), u, case when u is null then left(coalesce(new.raw_user_meta_data->>'name', new.raw_user_meta_data->>'full_name', ''), 80) else '' end) on conflict (id) do nothing;
  exception when unique_violation then insert into public.profiles (id, email) values (new.id, lower(new.email)) on conflict do nothing; end; return new; end $$;
create trigger soundpop_new_user after insert on auth.users for each row execute function public.on_new_user();

-- editors may change the music, never the ownership or the recycle bin; revisions only move forward
create function public.guard_project() returns trigger language plpgsql security definer set search_path = '' as $$ begin
  new.id := old.id; new.owner := old.owner; new.created_at := old.created_at; new.updated_at := now(); new.updated_by := auth.uid();
  if auth.uid() is distinct from old.owner then new.deleted_at := old.deleted_at; new.folder := old.folder; end if;
  if new.rev <> old.rev + 1 then raise exception 'revision conflict'; end if; return new; end $$;
create trigger soundpop_guard before update on public.projects for each row execute function public.guard_project();
create function public.trim_versions() returns trigger language plpgsql security definer set search_path = '' as $$ begin delete from public.project_versions where project_id = new.project_id and id not in (select id from public.project_versions where project_id = new.project_id order by created_at desc limit 30); return null; end $$;
create trigger soundpop_trim after insert on public.project_versions for each row execute function public.trim_versions();
create function public.hide_reported() returns trigger language plpgsql security definer set search_path = '' as $$ begin update public.public_presets set hidden = true where id = new.preset and (select count(*) from public.preset_reports where preset = new.preset) >= 3; return null; end $$;
create trigger soundpop_reports after insert on public.preset_reports for each row execute function public.hide_reported();

-- the author shown on a public preset is always the real account's username
create function public.stamp_author() returns trigger language plpgsql security definer set search_path = '' as $$ begin new.author := coalesce((select username from public.profiles where id = auth.uid()), 'A SoundPop user'); return new; end $$;
create trigger soundpop_author before insert on public.public_presets for each row execute function public.stamp_author();

alter table public.login_tries enable row level security; alter table public.profiles enable row level security; alter table public.projects enable row level security; alter table public.project_members enable row level security; alter table public.project_invites enable row level security; alter table public.project_versions enable row level security; alter table public.presets enable row level security; alter table public.public_presets enable row level security; alter table public.preset_reports enable row level security; alter table public.shares enable row level security;
create policy "see self and collaborators" on public.profiles for select to authenticated using (id = auth.uid() or public.shares_project_with(id));
create policy "read own or shared" on public.projects for select to authenticated using (owner = auth.uid() or public.can_edit(id));
create policy "create own" on public.projects for insert to authenticated with check (owner = auth.uid());
create policy "edit own or shared" on public.projects for update to authenticated using (owner = auth.uid() or (public.can_edit(id) and deleted_at is null)) with check (owner = auth.uid() or public.can_edit(id));
create policy "delete own" on public.projects for delete to authenticated using (owner = auth.uid());
create policy "see team" on public.project_members for select to authenticated using (public.can_edit(project_id));
create policy "owner removes, member leaves" on public.project_members for delete to authenticated using (user_id = auth.uid() or public.is_owner(project_id));
create policy "owner sees invites" on public.project_invites for select to authenticated using (public.is_owner(project_id));
create policy "owner invites" on public.project_invites for insert to authenticated with check (public.is_owner(project_id));
create policy "owner re-invites" on public.project_invites for update to authenticated using (public.is_owner(project_id)) with check (public.is_owner(project_id));
create policy "owner uninvites" on public.project_invites for delete to authenticated using (public.is_owner(project_id));
create policy "read versions" on public.project_versions for select to authenticated using (public.can_edit(project_id));
create policy "add versions" on public.project_versions for insert to authenticated with check (public.can_edit(project_id));
create policy "own presets" on public.presets for all to authenticated using (owner = auth.uid()) with check (owner = auth.uid());
create policy "browse public presets" on public.public_presets for select to authenticated using (not hidden or owner = auth.uid());
create policy "publish preset" on public.public_presets for insert to authenticated with check (owner = auth.uid() and not hidden);
create policy "remove own public preset" on public.public_presets for delete to authenticated using (owner = auth.uid());
create policy "report preset" on public.preset_reports for insert to authenticated with check (reporter = auth.uid());
create policy "see own reports" on public.preset_reports for select to authenticated using (reporter = auth.uid());
create policy "own shares" on public.shares for select to authenticated using (owner = auth.uid());
create policy "make shares" on public.shares for insert to authenticated with check (owner = auth.uid() and path like auth.uid()::text || '/%' and (project_id is null or public.can_edit(project_id)));
create policy "revoke shares" on public.shares for delete to authenticated using (owner = auth.uid());

create function public.my_invites() returns table (project_id uuid, name text, "from" text) language sql stable security definer set search_path = '' as $$ select i.project_id, p.name, coalesce(o.username, nullif(o.name, ''), 'A SoundPop user') from public.project_invites i join public.projects p on p.id = i.project_id left join public.profiles o on o.id = p.owner join auth.users u on u.id = auth.uid() where i.email = lower(u.email) and u.email_confirmed_at is not null and p.deleted_at is null $$;
create function public.accept_invite(p uuid) returns void language plpgsql security definer set search_path = '' as $$ declare e text; begin select lower(email) into e from auth.users where id = auth.uid() and email_confirmed_at is not null; delete from public.project_invites where project_id = p and email = e; if not found then raise exception 'This invitation is no longer available'; end if; insert into public.project_members (project_id, user_id) values (p, auth.uid()) on conflict do nothing; end $$;
create function public.decline_invite(p uuid) returns void language sql security definer set search_path = '' as $$ delete from public.project_invites where project_id = p and email = (select lower(email) from auth.users where id = auth.uid() and email_confirmed_at is not null) $$;
-- the only way to read a share without an account: you must already hold its token
create function public.open_share(t text) returns table (title text, path text) language sql stable security definer set search_path = '' as $$ select s.title, s.path from public.shares s where s.token = t $$;
create function public.delete_my_account() returns void language sql security definer set search_path = '' as $$ delete from auth.users where id = auth.uid() $$;
-- Supabase grants everything to these roles by default, so take it all back and hand out only what the app uses
revoke execute on all functions in schema public from public, anon, authenticated; revoke all on all tables in schema public from anon, authenticated;
grant execute on function public.is_owner(uuid), public.can_edit(uuid), public.shares_project_with(uuid), public.safe_uuid(text), public.my_invites(), public.accept_invite(uuid), public.decline_invite(uuid), public.delete_my_account() to authenticated;
grant execute on function public.set_username(text) to authenticated;
grant execute on function public.open_share(text), public.username_free(text), public.username_email(text, text) to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on public.login_tries from anon, authenticated; revoke insert, update, delete on public.profiles from anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('audio', 'audio', false, 52428800, array['audio/*','video/*','application/octet-stream']), ('shares', 'shares', true, 52428800, array['audio/mpeg']) on conflict (id) do nothing;
create policy "project audio read" on storage.objects for select to authenticated using (bucket_id = 'audio' and public.can_edit(public.safe_uuid(split_part(name, '/', 1))));
create policy "project audio add" on storage.objects for insert to authenticated with check (bucket_id = 'audio' and public.can_edit(public.safe_uuid(split_part(name, '/', 1))));
create policy "project audio delete" on storage.objects for delete to authenticated using (bucket_id = 'audio' and public.is_owner(public.safe_uuid(split_part(name, '/', 1))));
create policy "share files read own" on storage.objects for select to authenticated using (bucket_id = 'shares' and split_part(name, '/', 1) = auth.uid()::text);
create policy "share files add own" on storage.objects for insert to authenticated with check (bucket_id = 'shares' and split_part(name, '/', 1) = auth.uid()::text);
create policy "share files delete own" on storage.objects for delete to authenticated using (bucket_id = 'shares' and split_part(name, '/', 1) = auth.uid()::text);
do $$ begin alter publication supabase_realtime add table public.projects; exception when undefined_object then null; end $$;
