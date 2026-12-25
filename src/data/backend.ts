/** Where accounts live. Both values are public by design: the database rules decide who can read what. Never put a service_role or secret key here. Empty means accounts are off and hidden. */
export const BACKEND = { url: 'https://adckoztxmagckylrjpci.supabase.co', key: 'sb_publishable_Cb1wxxu4oLuP669Z0X7gjg_-AIy9C3O',
  /** Email and password sign-up. Off: Google only. Turning it on also needs an email sender, see DEPLOY.md. */
  email: false };
