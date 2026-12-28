-- The admin delete functions need a signed-in admin.
--
-- Each one turned callers away when their role "!= 'admin'". Someone who is not signed in has
-- no role (NULL), and NULL != 'admin' is not true, so that check let them through. The
-- functions run with full rights and anyone could call them, so knowing the ID of a clinic,
-- dog or collar was enough to delete it.

do $$
declare
  fn regprocedure;
begin
  foreach fn in array array[
    'public.admin_delete_dog(uuid)',
    'public.admin_bulk_delete_dogs(uuid[])',
    'public.admin_delete_device(uuid)',
    'public.admin_bulk_delete_devices(uuid[])',
    'public.admin_delete_clinic(uuid)',
    'public.admin_bulk_delete_clinics(uuid[])'
  ]::regprocedure[]
  loop
    -- The same function, but having no role now counts as not being an admin.
    execute replace(pg_get_functiondef(fn),
      'current_user_role() != ''admin''', 'current_user_role() is distinct from ''admin''');
    execute format('revoke execute on function %s from public, anon', fn);

    if has_function_privilege('anon', fn, 'execute')
       or pg_get_functiondef(fn) not like '%current_user_role() is distinct from ''admin''%' then
      raise exception '% is still open to people who are not signed in', fn;
    end if;
  end loop;
end;
$$;
