-- New accounts start active again.
--
-- The live database held an approval step from an unmerged branch (king-module): every new
-- account was marked inactive until an admin reactivated it. No app version or access rule
-- checks that mark, so it only mislabelled people, including new admins and vets.
--
-- This puts back the project's own function (same as 20260827223000_fix_auth_trigger.sql) and
-- clears the marks it left. Accounts an admin deactivated on purpose have a deactivated_at and
-- keep their mark.

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.users (id, name, email, role)
  values (
    new.id,
    coalesce(
      new.raw_user_meta_data ->> 'name',
      new.raw_user_meta_data ->> 'full_name',
      split_part(new.email, '@', 1)
    ),
    new.email,
    'owner'
  );
  insert into public.user_settings (user_id) values (new.id);
  return new;
end;
$$;

drop index if exists public.users_pending_activation_idx;

update public.users set is_active = true where not is_active and deactivated_at is null;
