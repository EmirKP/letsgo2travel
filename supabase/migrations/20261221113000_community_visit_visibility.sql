-- A forum badge never implies consent for posts or comments. Store the second
-- choice on the verified visit so removing the visit also revokes visibility.
begin;
alter table public.verified_visits
  add column show_social_badge boolean not null default false;

-- Preserve the challenge/verification, owner-only write and retention contract.
create or replace function public.visit_proof(p_user uuid, p_action text, p_code text default null,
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
  elsif p_action='socialBadge' then
    update public.verified_visits set show_social_badge=p_visible where user_id=p_user and country_code=p_code;
    if not found then raise exception 'invalid'; end if;
  elsif p_action is distinct from 'list' then raise exception 'invalid';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('code',country_code,'date',visit_day,'visible',show_badge,'socialVisible',show_social_badge)
    order by visit_day desc,country_code),'[]'::jsonb) into result from public.verified_visits where user_id=p_user;
  return jsonb_build_object('data',result,'created',added);
end;
$proof$;
revoke all on function public.visit_proof(uuid,text,text,uuid,bigint,int,boolean) from public,anon,authenticated;
grant execute on function public.visit_proof(uuid,text,text,uuid,bigint,int,boolean) to service_role;

notify pgrst,'reload schema';
commit;
