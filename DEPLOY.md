# Put SoundPop online

## 1. The link: GitHub Pages

1. Create a public GitHub repository called `soundpop` and push this folder to its `main` branch.
2. In the repository, open **Settings > Pages** and set **Source** to **GitHub Actions**.
3. Open **Actions**, choose **Publish**, and run it. The link is `https://YOUR-NAME.github.io/soundpop/`.

Every later push to `main` updates the same link. Open tabs offer the update within five minutes, and a refresh always loads the newest version. Saved work is not touched.

Do not change the repository name or add a custom domain after people start using it without accounts. Their projects are stored under the old address.

## 2. Accounts and cloud projects: Supabase (optional)

1. Create a free project at supabase.com.
2. Open **SQL Editor**, paste all of `supabase/migrations/0001_soundpop.sql`, and run it once. This creates the tables, the access rules, the private `audio` bucket and the `shares` bucket.
3. In **Authentication > URL Configuration**, set **Site URL** to your link and add it to **Redirect URLs**.
4. The app ships with Google sign-in only, so switch **Email** off under **Authentication > Sign In / Providers**. To offer email and password as well, set `email: true` in `src/data/backend.ts`, switch it back on and leave **Confirm email** on. Without it anyone could register someone else's address and receive their invitations. Supabase's own sender only delivers to your Supabase team, so connect a free sender under **Authentication > Emails > SMTP Settings**. A Gmail account works: host `smtp.gmail.com`, port `465`, your address, and an app password from your Google account.
5. Put the project URL and the publishable key in `src/data/backend.ts` and push. (Or set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as GitHub Actions variables, which win over the file.)

Both values are safe to publish, because the database rules decide who can read what. Never put the `service_role` or a secret key anywhere in this project.

**Google sign-in:** in Google Cloud Console create an OAuth client of type Web application. Set its redirect address to `https://YOUR-PROJECT.supabase.co/auth/v1/callback`. Paste the client ID and secret into **Authentication > Sign In / Providers > Google** in Supabase, and publish the consent screen so people outside your test list can use it. Every sign-in button appears by itself once this is on.

**Usernames:** people log in with an email or a username. The username is checked together with the password inside the database, so nobody can look up an address from a username, and ten wrong guesses pause that username for 15 minutes.

## Who can see what

| Data | Access |
| --- | --- |
| Projects, audio, versions | The owner, and people the owner invited who accepted |
| Project deletion, invitations | The owner only |
| My presets | Their owner |
| Shared presets | Anyone signed in. Three reports hide one |
| Listening links | Anyone with the link, until it is turned off |

These rules are in the migration file and tested by `tests/backend.test.ts`.

## Free limits, checked December 2026

| Service | Limit | What happens at the limit |
| --- | --- | --- |
| GitHub Pages | About 100 GB of traffic a month, 1 GB site. SoundPop is about 7 MB, and most visits load far less | GitHub may slow the site or contact you. Its terms do not allow running a commercial service on Pages |
| Supabase files | 1 GB in total for everyone, 50 MB per file | New audio stops uploading. Projects still save on the device and SoundPop says so |
| Supabase traffic | 5 GB a month, plus 5 GB cached | Requests can be restricted until the next month |
| Supabase database | 500 MB, 50,000 monthly users | The database becomes read-only until you make room |
| Supabase activity | Pauses after a week with no use | Accounts stop working until you press Restore in the dashboard. Local projects are unaffected |

1 GB holds roughly two hours of 24-bit mono recordings (about 8.6 MB a minute), or about seven hours of 320 kbps MP3s. Accounts therefore suit you and a group of friends, not thousands of users. Neither service charges you unless you choose a paid plan and add a card.

## Backups

- **One project:** Project panel, **Download backup**. The file holds everything and imports on any device.
- **Everything in the cloud:** the free Supabase plan has no automatic backups. Run `supabase db dump` for the database, and download the `audio` bucket from the Storage page.
