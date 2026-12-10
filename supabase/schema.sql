-- Raja Kallan: Supabase schema. Run this entire file in Supabase SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9]{6}$'),
  host_id uuid not null,
  status text not null default 'lobby' check (status in ('lobby','discussion','accusation','complete')),
  round_number integer not null default 0,
  scenario jsonb,
  started_at timestamptz,
  discussion_seconds integer not null default 240,
  accused_player_id uuid,
  caught boolean,
  created_at timestamptz not null default now()
);

create table if not exists public.players (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  user_id uuid not null,
  display_name text not null check (char_length(display_name) between 1 and 18),
  seat integer not null check (seat between 1 and 4),
  total_points integer not null default 0,
  connected boolean not null default true,
  joined_at timestamptz not null default now(),
  unique(room_id,user_id), unique(room_id,seat)
);

do $$ begin
  alter table public.rooms add constraint rooms_host_id_fkey foreign key (host_id) references auth.users(id) on delete cascade;
exception when duplicate_object then null; end $$;

create or replace function public.is_room_member(target_room uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.players p where p.room_id = target_room and p.user_id = auth.uid()) $$;
revoke all on function public.is_room_member(uuid) from public;
grant execute on function public.is_room_member(uuid) to authenticated;

create table if not exists public.private_roles (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  round_number integer not null,
  player_id uuid not null references public.players(id) on delete cascade,
  user_id uuid not null,
  role text not null check (role in ('Raja','Mantri','Police','Kallan')),
  clue text not null,
  created_at timestamptz not null default now(),
  unique(room_id,round_number,player_id)
);

create table if not exists public.round_results (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms(id) on delete cascade,
  round_number integer not null,
  player_id uuid not null references public.players(id) on delete cascade,
  role text not null,
  points_awarded integer not null,
  accused_player_id uuid,
  caught boolean not null,
  created_at timestamptz not null default now(),
  unique(room_id,round_number,player_id)
);

create index if not exists players_room_idx on public.players(room_id);
create index if not exists private_roles_user_round_idx on public.private_roles(user_id,room_id,round_number);
create index if not exists results_room_round_idx on public.round_results(room_id,round_number);

alter table public.rooms enable row level security;
alter table public.players enable row level security;
alter table public.private_roles enable row level security;
alter table public.round_results enable row level security;

-- Clients can read rooms/players/results only when they belong to that room.
drop policy if exists "room members read room" on public.rooms;
create policy "room members read room" on public.rooms for select to authenticated
using (public.is_room_member(rooms.id));
drop policy if exists "room members read players" on public.players;
create policy "room members read players" on public.players for select to authenticated
using (public.is_room_member(players.room_id));
drop policy if exists "players read own private role" on public.private_roles;
create policy "players read own or revealed roles" on public.private_roles for select to authenticated
using (user_id = auth.uid() or exists (select 1 from public.rooms r where r.id = private_roles.room_id and r.status = 'complete'));
drop policy if exists "room members read results" on public.round_results;
create policy "room members read results" on public.round_results for select to authenticated
using (public.is_room_member(round_results.room_id));

-- No client INSERT/UPDATE/DELETE policies are intentionally provided. All mutations
-- pass through the authenticated game-api Edge Function using server-side credentials.

do $$ begin
  alter publication supabase_realtime add table public.rooms;
exception when duplicate_object then null; when others then
  if sqlstate <> '42710' then raise; end if;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.players;
exception when duplicate_object then null; when others then
  if sqlstate <> '42710' then raise; end if;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.round_results;
exception when duplicate_object then null; when others then
  if sqlstate <> '42710' then raise; end if;
end $$;

-- Explicit browser privileges: SELECT only; writes are handled by the Edge Function.
grant select on public.rooms, public.players, public.private_roles, public.round_results to authenticated;
revoke insert, update, delete, truncate, references, trigger on public.rooms, public.players, public.private_roles, public.round_results from anon, authenticated;
