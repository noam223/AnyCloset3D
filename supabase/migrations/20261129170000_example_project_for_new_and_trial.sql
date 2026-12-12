-- Copy the three closets from "רן ושירה פרנק" into a sample project
-- for every new account and every trial subscriber. Customer contact
-- details and captured preview images are not copied.

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS is_example boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS projects_user_example_idx
  ON public.projects (user_id)
  WHERE is_example;

CREATE OR REPLACE FUNCTION private.projects_trial_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
declare
  v_status     text;
  v_trial_ends timestamptz;
  v_max        int;
  v_count      int;
begin
  select subscription_status, trial_ends_at, max_projects
    into v_status, v_trial_ends, v_max
    from public.profiles
   where id = new.user_id;

  new.owner_is_trial := coalesce(v_status = 'trial', false);

  -- The sample project is included with the account and does not use a trial slot.
  if coalesce(new.is_example, false) then
    return new;
  end if;

  if tg_op <> 'INSERT' or not new.owner_is_trial or private.is_app_admin() then
    return new;
  end if;

  if v_trial_ends is not null and v_trial_ends <= now() then
    raise exception 'trial_expired' using errcode = '42501';
  end if;

  if v_max = 0 then
    return new;
  end if;

  select count(*) into v_count
    from public.projects
   where user_id = new.user_id
     and coalesce(is_example, false) = false;
  if v_count >= coalesce(v_max, 3) then
    raise exception 'trial_project_limit' using errcode = '42501';
  end if;

  return new;
end;
$$;

CREATE OR REPLACE FUNCTION public.example_project_payload()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
declare
  v jsonb;
  v_cart jsonb;
begin
  select project_data into v
    from public.projects
   where name = 'רן ושירה פרנק'
   order by updated_at desc nulls last
   limit 1;
  if v is null then
    raise exception 'example source project missing';
  end if;

  select coalesce(jsonb_agg(cleaned order by ord), '[]'::jsonb)
    into v_cart
  from (
    select ord,
      jsonb_set(
        case
          when jsonb_typeof(elem->'spec'->'cornerAngle') = 'object' then
            jsonb_set(
              elem,
              '{spec,cornerAngle}',
              (elem->'spec'->'cornerAngle') - 'imgOpen' - 'imgDoors'
            )
          else elem
        end,
        '{spec,cabinetNotes}',
        '""'::jsonb,
        true
      ) as cleaned
    from jsonb_array_elements(coalesce(v->'orderCart', '[]'::jsonb))
      with ordinality as t(elem, ord)
  ) s;

  v := jsonb_set(v, '{orderCart}', v_cart);
  v := jsonb_set(
    v,
    '{customer}',
    '{"name":"","phone":"","address":"","orderNum":"","deliveryDate":""}'::jsonb
  );
  v := jsonb_set(v, '{orderStatus}', '"quote"'::jsonb);
  v := jsonb_set(
    v,
    '{orderForm}',
    '{"factory":{"title":"","notes":""},"customer":{"title":"","notes":""}}'::jsonb
  );
  return v;
end;
$$;

REVOKE ALL ON FUNCTION public.example_project_payload() FROM public;
REVOKE ALL ON FUNCTION public.example_project_payload() FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.seed_example_project(p_user_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
declare
  v_id uuid;
  v_thumb text;
begin
  if p_user_id is null then
    return null;
  end if;

  if auth.uid() is not null
     and auth.uid() is distinct from p_user_id
     and not private.is_app_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select id into v_id
    from public.projects
   where user_id = p_user_id
     and is_example = true
   limit 1;
  if v_id is not null then
    return v_id;
  end if;

  select thumbnail into v_thumb
    from public.projects
   where name = 'רן ושירה פרנק'
   order by updated_at desc nulls last
   limit 1;

  insert into public.projects (
    user_id, name, project_data, thumbnail, cabinet_count,
    is_example, is_pinned, order_status, customer_name, customer_order_num
  )
  values (
    p_user_id,
    'פרויקט לדוגמה',
    public.example_project_payload(),
    v_thumb,
    3,
    true,
    true,
    'quote',
    null,
    null
  )
  returning id into v_id;

  return v_id;
end;
$$;

REVOKE ALL ON FUNCTION public.seed_example_project(uuid) FROM public;
REVOKE ALL ON FUNCTION public.seed_example_project(uuid) FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
begin
  insert into public.profiles (id, plan, subscription_status, email, full_name, created_at)
  values (
    new.id,
    'free',
    'active',
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', ''),
    now()
  )
  on conflict (id) do update
    set email = excluded.email,
        full_name = coalesce(excluded.full_name, public.profiles.full_name),
        created_at = coalesce(public.profiles.created_at, excluded.created_at);

  begin
    perform public.seed_example_project(new.id);
  exception when others then
    raise warning 'seed_example_project failed for %: %', new.id, sqlerrm;
  end;
  return new;
exception when others then
  raise warning 'handle_new_user failed for %: %', new.id, sqlerrm;
  return new;
end;
$$;

CREATE OR REPLACE FUNCTION public.start_my_trial(p_plan text)
RETURNS timestamp with time zone
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
declare
  v_ends timestamptz := now() + interval '7 days';
  v_rows int;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  if p_plan like 'company_%' then
    raise exception 'מסלול חברה נפתח בתיאום איתנו' using errcode = '42501';
  end if;

  if p_plan not in (
    'designer_basic', 'designer_basic_annual', 'designer_premium', 'designer_premium_annual',
    'designer_single', 'designer_monthly', 'designer_annual',
    'carpenter_basic', 'carpenter_basic_annual', 'carpenter_pro', 'carpenter_pro_annual'
  ) then
    raise exception 'Unknown plan' using errcode = '22023';
  end if;

  update public.profiles
     set plan = p_plan,
         subscription_status = 'trial',
         trial_ends_at = v_ends,
         updated_at = now()
   where id = auth.uid()
     and coalesce(plan, 'free') = 'free'
     and trial_ends_at is null
     and company_id is null;

  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    raise exception 'תקופת הניסיון כבר נוצלה בחשבון הזה' using errcode = '42501';
  end if;

  begin
    perform public.seed_example_project(auth.uid());
  exception when others then
    raise warning 'seed_example_project failed for %: %', auth.uid(), sqlerrm;
  end;
  return v_ends;
end;
$$;

-- Current trial accounts receive the sample now. New signups get it from handle_new_user.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT id FROM public.profiles WHERE subscription_status = 'trial'
  LOOP
    PERFORM public.seed_example_project(r.id);
  END LOOP;
END $$;
