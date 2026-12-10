# Raja Kallan — Supabase multiplayer game

Four-player Raja–Kallan–Police–Mantri game. The frontend is static HTML/CSS/JavaScript and is published through GitHub Pages. Supabase provides anonymous authentication, Postgres, RLS, Realtime and the `game-api` Edge Function.

## Current integration notes

This frontend has been updated to integrate with the Supabase `game-api` version 5 changes described by the project owner:

- Independent Supabase anonymous sessions are persisted in browser storage.
- The last room code and room ID are retained so the same authenticated user can attempt to resume the room.
- Reopening the page calls the `join` action to reconnect the existing authenticated player.
- The frontend sends heartbeats every 15 seconds. It does not call `leave` just because a tab is closed.
- Lobby readiness is shown per player. The host's Start button is enabled only when four players are present, connected and Ready. The backend remains authoritative.
- After a completed round, players can mark themselves Ready for the next round.
- Police prompts are loaded from `public.private_room_prompts` only when the current player's own private role is `Police`.
- The Police Toolkit and accusation interface are hidden from non-Police players.
- Room, player, result and protected-prompt changes are subscribed to through Supabase Realtime, with a polling fallback.

**Important backend compatibility warning:** The `supabase/functions/game-api/index.ts` file in this original repository is the older starter implementation. The Supabase Dashboard agent deployed version 5 directly and changed the database schema/RPCs. Do **not** deploy the old function file from this ZIP over the active version 5 function. Keep the deployed Supabase version 5 function active unless you obtain and replace this source file with the matching version 5 source.

The existing `supabase/schema.sql` is also the original starter schema, not a migration for the current version 5 database. Do not rerun it against the live project as a replacement for the current schema.

## Project settings

- Supabase project URL: `https://iahiwwoptpjnhjnqtzgk.supabase.co`
- Supabase project ref: `iahiwwoptpjnhjnqtzgk`
- Frontend publishable key is configured in `public/js/app.js`. It is intended for browser use.
- Never place a Supabase secret or service-role key in frontend code or commit it to GitHub.

## Publish the frontend

1. Extract this ZIP.
2. Open the GitHub repository `Gokulgoky1/The-king-Liar`.
3. Replace the repository's files with the contents of this project (keep the `.github/workflows/pages.yml` workflow).
4. Commit the changes to the `main` branch.
5. GitHub Actions should publish the `public/` folder to GitHub Pages.
6. Open `https://gokulgoky1.github.io/The-king-Liar/` and test with four independent authenticated browser sessions.

## Frontend/backend contract expected by this build

The frontend expects the active version 5 Edge Function to support:
- `create`, `join`, `start`, `accuse`, `leave`
- `ready` with `{ ready: boolean }`
- `heartbeat`
- `disconnect` (available for explicit disconnect handling; this frontend relies on heartbeat expiry for an unannounced tab close)

It expects these database fields/tables from the version 5 migration:
- `players.ready`
- `players.last_seen_at`
- `private_room_prompts(room_id, round_number, prompts)`

The `private_room_prompts` table must remain protected by the Police-only RLS policy and must be included in `supabase_realtime`. The frontend never queries this table for non-Police users. Backend authorization remains mandatory; hiding UI elements is not a security boundary.

## Test checklist

- Use four separate browser profiles or devices. Each should have a different Supabase anonymous user ID.
- Create a room and join the other three players.
- Verify all four players appear and live updates arrive.
- Verify each player can toggle Ready/Not Ready.
- Verify the host cannot start until all four players are connected and Ready.
- Verify the backend rejects a direct start request if any player is not Ready.
- Verify only Police receives the three prompts and accusation controls.
- Verify non-Police users cannot SELECT rows from `private_room_prompts`.
- Refresh a player browser and verify the same anonymous identity and room membership are restored.
- Close a tab without clearing browser storage, wait for heartbeat expiry if needed, reopen it and verify reconnection.
- Complete an accusation and confirm all screens update and scores are consistent.
- Verify all players can mark Ready for the next round and the host can start only when all four are Ready.

## Important limitations

This ZIP updates the frontend code, but it does not prove the live deployment works. Browser-based authenticated tests, realtime delivery tests, and same-IP tests have not been performed here. The Supabase version 5 backend was changed separately through the Supabase Dashboard agent. Keep the backend/frontend versions aligned.
