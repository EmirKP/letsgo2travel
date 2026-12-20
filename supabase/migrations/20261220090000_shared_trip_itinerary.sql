-- Only a deliberate owner action creates a shared route. No private plan is copied.
create table if not exists public.shared_trip_itineraries (
  trip_id uuid primary key references public.trips(id) on delete cascade,
  revision integer not null check (revision > 0),
  stops jsonb not null check (jsonb_typeof(stops) = 'array' and jsonb_array_length(stops) <= 80),
  updated_at timestamptz not null default now()
);
alter table public.shared_trip_itineraries enable row level security;
revoke all on public.shared_trip_itineraries from public, anon, authenticated;

create or replace function public.shared_trip_itinerary(
  p_trip_id uuid, p_user_id uuid, p_action text, p_revision integer, p_stops jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  member_role text;
  first_day date;
  last_day date;
  owner_id uuid;
  item jsonb;
  route public.shared_trip_itineraries%rowtype;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'service role required'; end if;
  if p_action is null or p_action not in ('read', 'create', 'replace') then raise exception 'itinerary_invalid'; end if;
  -- Serialize with membership changes and trip deletion, in the same lock order.
  if p_action <> 'read' then
    select start_date, end_date, user_id into first_day, last_day, owner_id
      from public.trips where id = p_trip_id for update;
  end if;
  select role into member_role from public.trip_members
    where trip_id = p_trip_id and user_id = p_user_id for share;
  if member_role is null then raise exception 'trip_forbidden'; end if;
  if p_action = 'read' then
    select * into route from public.shared_trip_itineraries where trip_id = p_trip_id;
  elsif p_action = 'create' then
    if member_role <> 'owner' or owner_id is distinct from p_user_id then raise exception 'trip_forbidden'; end if;
    if p_revision is distinct from 0 or p_stops is distinct from '[]'::jsonb then raise exception 'itinerary_invalid'; end if;
    insert into public.shared_trip_itineraries(trip_id, revision, stops)
      values(p_trip_id, 1, '[]'::jsonb) on conflict (trip_id) do nothing returning * into route;
    if not found then raise exception 'itinerary_conflict'; end if;
  else
    if member_role not in ('owner','editor') then raise exception 'trip_forbidden'; end if;
    if p_revision is null or p_revision < 1 or jsonb_typeof(p_stops) is distinct from 'array' then raise exception 'itinerary_invalid'; end if;
    if jsonb_array_length(p_stops) > 80 then raise exception 'itinerary_invalid'; end if;
    for item in select value from jsonb_array_elements(p_stops) loop
      if jsonb_typeof(item) <> 'object' then raise exception 'itinerary_invalid'; end if;
      if item - array['day','id','title'] <> '{}'::jsonb
        or jsonb_typeof(item->'title') is distinct from 'string'
        or length(btrim(item->>'title')) not between 1 and 100
        or (item->>'title') ~ '[[:cntrl:]]'
        or coalesce(item->>'id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
        or coalesce(item->>'day','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      then raise exception 'itinerary_invalid'; end if;
      if (item->>'day')::date not between first_day and last_day then raise exception 'itinerary_invalid'; end if;
    end loop;
    if exists (select 1 from jsonb_array_elements(p_stops) group by lower(value->>'id') having count(*) > 1)
      then raise exception 'itinerary_invalid'; end if;
    update public.shared_trip_itineraries set stops = p_stops, revision = revision + 1, updated_at = now()
      where trip_id = p_trip_id and revision = p_revision returning * into route;
    if not found then raise exception 'itinerary_conflict'; end if;
  end if;
  return jsonb_build_object('revision', coalesce(route.revision, 0), 'stops', coalesce(route.stops, '[]'::jsonb), 'role', member_role);
exception when datetime_field_overflow or invalid_datetime_format then raise exception 'itinerary_invalid';
end;
$$;
revoke all on function public.shared_trip_itinerary(uuid,uuid,text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.shared_trip_itinerary(uuid,uuid,text,integer,jsonb) to service_role;
