-- Accounts are Google only for now, so nobody needs to log in with a username and password. To offer it later: grant execute on function public.username_email(text, text) to anon, authenticated;
revoke execute on function public.username_email(text, text) from anon, authenticated;
