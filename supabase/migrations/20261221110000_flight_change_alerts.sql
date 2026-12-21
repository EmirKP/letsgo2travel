-- Optional managed-flight change notifications. Neither device registration nor
-- an existing Live Activity counts as consent. No schedule is installed here.
begin;
alter table public.flight_native_refresh_queue
  add column change_alerts_enabled boolean not null default false;

create or replace function public.flight_change_alert_preference(p_user uuid, p_trip_id uuid, p_enabled boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare current_value boolean;
begin
  select q.change_alerts_enabled into current_value
    from public.flight_native_refresh_queue q
    join public.trips t on t.id=q.trip_id and t.user_id=q.user_id
    where q.trip_id=p_trip_id and q.user_id=p_user
      and (p_enabled is false or (not q.terminal and t.status in ('upcoming','active') and exists(
        select 1 from public.trip_flight_provider_data d where d.trip_id=q.trip_id and d.user_id=q.user_id
        and d.expires_at>now() and d.data->>'nativeDisplayAllowed'='true'
      ))) for update of q;
  if not found then return null; end if;
  if p_enabled is null or p_enabled=current_value then return current_value; end if;
  -- Cancel the pending lease. A refresh already in flight cannot subsequently
  -- resolve any APNs token under that lease, even after a quick re-enable.
  update public.flight_native_refresh_queue
    set change_alerts_enabled=p_enabled, lease_id=null, lease_until=null
    where trip_id=p_trip_id and user_id=p_user;
  return p_enabled;
end;
$$;
revoke all on function public.flight_change_alert_preference(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.flight_change_alert_preference(uuid,uuid,boolean) to service_role;

-- A separate name prevents an upgraded worker from consuming old unconsented
-- batches during a staggered release. Retire the old service-role entry point.
revoke execute on function public.claim_flight_native_refresh_batch(integer) from service_role;
create or replace function public.claim_flight_change_refresh_batch(p_limit integer default 10)
returns table(trip_id uuid,user_id uuid,lease_id uuid,generation bigint)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.flight_lookup_refresh_ready() then return; end if;
  return query
  with due as (
    select q.trip_id from public.flight_native_refresh_queue q
    join public.trips t on t.id=q.trip_id and t.user_id=q.user_id
    left join public.trip_flight_provider_data d on d.trip_id=q.trip_id and d.user_id=q.user_id
    where q.next_attempt_at<=now() and (q.lease_until is null or q.lease_until<=now())
      and q.generation<=floor(extract(epoch from now()+interval '30 seconds'))
      and exists(
        select 1 from public.live_activity_tokens k
        join public.live_activity_installation_sessions s on s.installation_id=k.installation_id
          and s.user_id=k.user_id and s.session_epoch=k.session_epoch and s.generation=k.session_generation and s.active
        left join public.flight_native_refresh_deliveries x on x.trip_id=q.trip_id and x.token_id=k.id
        where k.trip_id=q.trip_id and k.user_id=q.user_id and k.enabled and k.token_type='activity_update'
          and not exists(select 1 from public.live_activity_epoch_bars b where b.installation_id=k.installation_id and b.epoch=k.session_epoch)
          and (not q.terminal or coalesce(x.sent_generation,0)<q.generation)
      )
      and (q.terminal or d.trip_id is null or d.expires_at<=now() or t.status not in ('upcoming','active')
        or (q.change_alerts_enabled and d.data->>'nativeDisplayAllowed'='true' and d.data->>'departureAt' is not null
          and (d.data->>'departureAt')::timestamptz<=now()+interval '2 hours'))
    order by q.next_attempt_at,q.trip_id for update of q skip locked limit least(10,greatest(1,coalesce(p_limit,10)))
  )
  update public.flight_native_refresh_queue q set lease_id=gen_random_uuid(),lease_until=now()+interval '55 seconds',next_attempt_at=now()+interval '5 minutes'
  from due where q.trip_id=due.trip_id returning q.trip_id,q.user_id,q.lease_id,q.generation;
end;
$$;
revoke all on function public.claim_flight_change_refresh_batch(integer) from public,anon,authenticated;
grant execute on function public.claim_flight_change_refresh_batch(integer) to service_role;

commit;
