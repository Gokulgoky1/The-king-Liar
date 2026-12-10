# Raja Kallan — Supabase multiplayer starter

A four-player, phone-friendly online version of Raja–Kallan–Police–Mantri. This package uses Supabase Anonymous Auth, Postgres, Row Level Security, Realtime, and one Edge Function. The frontend is static HTML/CSS/JavaScript and can be hosted on GitHub Pages.

> **Status:** This is an implementation starter, not a deployed or live-tested service. You must configure your Supabase project and deploy the SQL/function before players can connect. Never put a Supabase `service_role`/secret key in frontend code or share it in chat.

## Game rules currently implemented

- Four players join a six-character room code.
- The host starts each round when all four seats are filled.
- Each player receives one private role and clue. The four roles are Raja, Mantri, Police and Kallan.
- Players discuss the case for four minutes. The Police sees three suggested prompts.
- After four minutes, only Police can accuse one other player.
- Roles are revealed and points are added to the cumulative leaderboard: Raja 1000, Mantri 800, Police 500 if correct (otherwise 0), Kallan 0 if caught (500 if not caught).
- Three sample cases rotate by round. Discussion/voice is outside the app; no voice chat is included.

## 1. Configure Supabase

1. Open your Supabase project: `https://supabase.com/dashboard/project/iahiwwoptpjnhjnqtzgk`.
2. Confirm **Authentication → Sign In / Providers → Anonymous Sign-ins** is enabled (your screenshot showed it enabled).
3. In **Project Settings → API**, copy the **Project URL** and **Publishable key**. Do not use a secret/service-role key in the browser.
4. Open **SQL Editor → New query**, paste all of `supabase/schema.sql`, and run it. This creates tables, RLS policies and Realtime publication entries.
5. Check **Database → Publications → supabase_realtime** and confirm `rooms`, `players`, and `round_results` are included if the SQL editor reports a publication issue.

## 2. Frontend connection (already filled in)

The supplied `public/js/app.js` is preconfigured with the project URL and publishable key provided by the project owner. No additional frontend key editing is required. The publishable key is intended for browser use; RLS is the security boundary.

## 3. Deploy the Edge Function

Install Node.js (LTS) and the Supabase CLI. Then, from this project folder:

```bash
npm install -g supabase
supabase login
supabase link --project-ref iahiwwoptpjnhjnqtzgk
```

Set the server-side secrets. The service role key is available under **Project Settings → API** (label may vary between legacy service_role and secret key). Use it only as a function secret:

```bash
supabase secrets set SUPABASE_URL=https://iahiwwoptpjnhjnqtzgk.supabase.co
supabase secrets set SUPABASE_ANON_KEY=YOUR_PUBLISHABLE_OR_ANON_KEY
supabase secrets set SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVICE_ROLE_SECRET
```

Deploy the function:

```bash
supabase functions deploy game-api --no-verify-jwt
```

The function verifies the caller's access token itself, then uses its server-side key for controlled writes. Do not commit secrets to GitHub.

## 4. Run locally or publish

For a quick local static preview, use any static web server from the `public` folder, for example:

```bash
cd public
python -m http.server 8080
```

Open `http://localhost:8080`. For public play, publish the contents of `public/` using GitHub Pages:

1. Create a GitHub repository and upload the contents of this project to the `main` branch.
2. In repository **Settings → Pages → Build and deployment → Source**, choose **GitHub Actions**. The included `.github/workflows/pages.yml` publishes the `public/` folder automatically on each push to `main`.
3. Open the published URL on four separate phones and test a complete round.

## 5. Test checklist

- Create a room on phone 1; join from phones 2–4.
- Confirm the lobby shows four players on every device.
- Start from the host device. Each phone should only see its own role/clue.
- Confirm the timer is synchronized from the shared `started_at` timestamp.
- Confirm non-Police cannot submit an accusation and Police cannot accuse before 4 minutes.
- Accuse a player and verify role reveal and cumulative scores.
- Start another round and verify a new role assignment and case.
- Refresh one phone and verify its anonymous session reconnects.

## Security notes and known limitations

- RLS prevents a player from selecting another player's private role/clue. Public room/player/results reads are restricted to room members.
- All game mutations go through the Edge Function. No direct client write policies are created.
- Anonymous sign-in is frictionless and can be abused. Configure CAPTCHA/rate limiting in Supabase Auth before sharing the public URL widely.
- Anonymous identity is tied to that browser's stored session. Clearing browser storage or changing browsers creates a new identity; a player may not recover their old seat automatically.
- The host must remain available to start subsequent rounds. A disconnected player's seat is retained during an active round.
- This is a prototype: add rate limiting, automated tests, stronger abuse controls and a privacy notice before production use. Supabase quotas and free-tier terms can change.
