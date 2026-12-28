-- Reading a dog's telemetry, stress results and alerts checks access once per query
-- instead of once per row (ADR-028). Who can see what does not change.
--
-- The old rules looked up the owner or called is_clinic_member(dog_id) for each row, about
-- 0.5 ms a time on the hosted database. That is half a second per 1,000 readings, so a long
-- report or a busy dog's 14-day chart could pass the 8 s statement timeout.

-- Give up rather than queue behind a long read and hold up the collar's inserts.
set local lock_timeout = '3s';

-- Every dog the signed-in person may read: is_dog_owner() or is_clinic_member(), as a list.
-- The three functions state one rule, so change them together.
create or replace function public.readable_dog_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select d.id
  from public.dogs d
  where d.owner_user_id = auth.uid()
     or d.id in (select o.dog_id from public.dog_owners o where o.user_id = auth.uid())
     or (select public.current_user_role()) = 'admin'
     or (
       (select public.current_user_role()) in ('vet_staff', 'veterinarian')
       and d.clinic_id = (select public.current_clinic_id())
     );
$$;

-- The list doesn't depend on the row, so each query works it out once. It includes linked
-- owners, who had a second policy on each table.
alter policy telemetry_select_owner_or_clinic on public.telemetry_readings
  using (dog_id in (select public.readable_dog_ids()));
drop policy telemetry_readings_linked_owner_select on public.telemetry_readings;

alter policy stress_classifications_select_owner_or_clinic on public.stress_classifications
  using (dog_id in (select public.readable_dog_ids()));
drop policy stress_classifications_linked_owner_select on public.stress_classifications;

alter policy alerts_select_owner_or_clinic on public.alerts
  using (dog_id in (select public.readable_dog_ids()));
drop policy alerts_linked_owner_select on public.alerts;
