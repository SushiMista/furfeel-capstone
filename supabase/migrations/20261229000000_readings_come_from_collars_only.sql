-- ADR-031: readings and results come only from a collar, through telemetry-intake.
--
-- Pairing a collar on the dashboard also saved six made-up readings, each with a "calm"
-- result, and set the collar to 95% battery and seen just now.

-- 1. No app can add readings or results any more.
drop function public.seed_dog_biotelemetry(uuid, uuid, integer, integer, integer);
drop policy telemetry_insert_clinic_staff on public.telemetry_readings;
drop policy stress_insert_clinic_staff on public.stress_classifications;

-- 2. Nor set a collar's battery, last seen or key. Registering, renaming, pairing and
--    retiring a collar use only these columns.
revoke insert, update on public.devices from anon, authenticated;
grant insert (device_code, display_name, dog_id, status, firmware_version),
      update (device_code, display_name, dog_id, status, firmware_version)
  on public.devices to authenticated;

-- 3. The made-up rows already saved. The results are deleted. The readings are kept, because
--    raw telemetry is never deleted (ADR-003), but under no dog, so nothing shows or counts them.
delete from public.stress_classifications s
  using public.telemetry_readings t
  where t.id = s.telemetry_reading_id and t.raw_payload ->> 'simulated' = 'true';

update public.telemetry_readings
  set dog_id = '00000000-0000-0000-0000-000000000000'
  where raw_payload ->> 'simulated' = 'true';

-- A collar that never sent a real reading has no battery level or last seen yet.
update public.devices d
  set battery_percent = null, last_seen_at = null
  where not exists (
    select 1 from public.telemetry_readings t
    where t.device_id = d.id and t.raw_payload ->> 'simulated' is distinct from 'true'
  );
