-- People who share a project can see each other's username, never each other's email address.
revoke select on public.profiles from anon, authenticated;
grant select (id, username, name, created_at) on public.profiles to authenticated;
