-- The API resolves the coarse one-off position and checks the network country.
-- Only the derived country, calendar date and the user's badge choice are kept.
create table public.verified_visits (
  user_id uuid not null references auth.users(id) on delete cascade,
  country_code text not null check (country_code ~ '^[A-Z]{3}$'),
  visit_day date not null,
  show_badge boolean not null default false,
  primary key(user_id,country_code)
);
create table public.visit_challenges (
  user_id uuid primary key references auth.users(id) on delete cascade,
  token uuid not null default gen_random_uuid(),
  issued_at timestamptz not null default now(),
  last_success timestamptz
);
alter table public.verified_visits enable row level security;
alter table public.visit_challenges enable row level security;
revoke all on public.verified_visits,public.visit_challenges from public, anon, authenticated, service_role;
grant select on public.verified_visits to service_role;
create policy visit_owner_read on public.verified_visits for select to authenticated
  using ((select auth.uid())=user_id);
grant select (user_id,country_code) on public.verified_visits to authenticated;

create function public.visit_proof(p_user uuid, p_action text, p_code text default null,
  p_token uuid default null, p_measured bigint default null, p_offset int default null,
  p_visible boolean default null) returns jsonb
language plpgsql security definer set search_path='' as $proof$
declare
  challenge public.visit_challenges;
  added boolean := false;
  result jsonb;
begin
  if p_user is null then raise exception 'invalid'; end if;
  if p_action='start' then
    insert into public.visit_challenges as c(user_id) values (p_user)
    on conflict(user_id) do update set token=gen_random_uuid(), issued_at=now()
      where c.issued_at < now()-interval '4 seconds'
    returning * into challenge;
    if not found then raise exception 'too_many'; end if;
    return jsonb_build_object('challenge',challenge.token);
  elsif p_action='verify' then
    select * into challenge from public.visit_challenges where user_id=p_user for update;
    if not found or challenge.token is distinct from p_token or challenge.issued_at < now()-interval '60 seconds'
      or p_measured is null or to_timestamp(p_measured/1000.0) < challenge.issued_at - interval '3 seconds'
      or to_timestamp(p_measured/1000.0) not between now()-interval '30 seconds' and now()+interval '3 seconds'
      or p_offset is null or p_offset not between -840 and 720 then raise exception 'expired'; end if;
    if not exists(select 1 from public.verified_visits where user_id=p_user and country_code=p_code) then
      if challenge.last_success > now()-interval '15 minutes'
        or (select count(*) from public.verified_visits where user_id=p_user and visit_day>=current_date-1) >= 5
      then raise exception 'too_many'; end if;
      insert into public.verified_visits(user_id,country_code,visit_day)
        values(p_user,p_code,((now() at time zone 'UTC')-p_offset*interval '1 minute')::date)
        on conflict do nothing;
      added := found;
    end if;
    update public.visit_challenges set token=gen_random_uuid(),
      last_success=case when added then now() else last_success end where user_id=p_user;
  elsif p_action='remove' then
    delete from public.visit_challenges where user_id=p_user;
    delete from public.verified_visits where user_id=p_user and country_code=p_code;
  elsif p_action='badge' then
    update public.verified_visits set show_badge=p_visible where user_id=p_user and country_code=p_code;
    if not found then raise exception 'invalid'; end if;
  elsif p_action is distinct from 'list' then raise exception 'invalid';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('code',country_code,'date',visit_day,'visible',show_badge)
    order by visit_day desc,country_code),'[]'::jsonb) into result from public.verified_visits where user_id=p_user;
  return jsonb_build_object('data',result,'created',added);
end;
$proof$;
revoke all on function public.visit_proof(uuid,text,text,uuid,bigint,int,boolean) from public,anon,authenticated;
grant execute on function public.visit_proof(uuid,text,text,uuid,bigint,int,boolean) to service_role;

-- Same opt-in, blocks, aliases, points and level cut-offs as the previous projection.
create or replace function public.get_verified_explorer_scores(p_country_aliases jsonb)
returns table (user_id uuid, username text, visited_count bigint, points bigint, level text, hidden boolean)
language sql stable security definer set search_path = '' as $scores$
  with evidence as (
    select v.user_id, v.country_code from public.travel_verifications v
    where v.status='approved' and v.verification_method='document'
    union all
    select v.user_id, v.country_code from public.verified_visits v
  ), counts as (
    select p.id, p.username, count(distinct a.value) as country_count,
      exists(select 1 from public.leaderboard_blocks b where b.user_id=p.id) as blocked
    from public.profiles p
    left join evidence v on v.user_id=p.id
    left join jsonb_each_text(p_country_aliases) a on a.key=upper(trim(v.country_code))
    where p.opt_in_leaderboard is true and nullif(trim(p.username),'') is not null
    group by p.id,p.username
  )
  select c.id,c.username,c.country_count,c.country_count*10,
    case when c.country_count>=25 then 'Dünya Gezgini'
      when c.country_count>=10 then 'Balkan Kaşifi'
      when c.country_count>=5 then 'Rota Meraklısı' else 'Yeni Kaşif' end,
    c.blocked from counts c;
$scores$;
revoke all on function public.get_verified_explorer_scores(jsonb) from public,anon,authenticated;
grant execute on function public.get_verified_explorer_scores(jsonb) to service_role;
notify pgrst,'reload schema';
