-- Admin panel ops: recent payments, manual/Grow refund, help chat list, app_admins management.

-- ── Recent payments (billing tab) ────────────────────────────────────────────
create or replace function public.admin_list_recent_payments(p_limit int default 40)
returns table (
  id uuid,
  user_id uuid,
  email text,
  full_name text,
  plan text,
  sum numeric,
  source text,
  paid_at timestamptz,
  asmachta text,
  transaction_id text,
  refunded_sum numeric,
  refunded_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.assert_app_admin();
  return query
  select sp.id, sp.user_id, sp.email, p.full_name, sp.plan, sp.sum, sp.source, sp.paid_at,
         sp.asmachta, sp.transaction_id, sp.refunded_sum, sp.refunded_at
    from public.subscription_payments sp
    left join public.profiles p on p.id = sp.user_id
   order by sp.paid_at desc nulls last
   limit greatest(1, least(coalesce(p_limit, 40), 200));
end;
$$;

revoke all on function public.admin_list_recent_payments(int) from public, anon;
grant execute on function public.admin_list_recent_payments(int) to authenticated;

-- ── Refund last/specific payment via Grow (or mark manually) ─────────────────
create or replace function public.admin_refund_payment(
  p_payment_id uuid,
  p_sum numeric default null,
  p_note text default null,
  p_manual_only boolean default false
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pay public.subscription_payments%rowtype;
  v_sum numeric;
  v_token text;
begin
  perform private.assert_app_admin();

  select * into v_pay from public.subscription_payments where id = p_payment_id for update;
  if not found then
    raise exception 'payment not found';
  end if;
  if v_pay.refunded_at is not null then
    raise exception 'payment already refunded';
  end if;

  v_sum := coalesce(nullif(p_sum, 0), v_pay.sum);
  if v_sum is null or v_sum <= 0 then
    raise exception 'invalid refund sum';
  end if;

  if p_manual_only or v_pay.transaction_id is null then
    update public.subscription_payments
       set refunded_sum = v_sum, refunded_at = now()
     where id = v_pay.id;
    insert into public.billing_actions (user_id, action, sum, request, payment_id, status, completed_at)
    values (v_pay.user_id, 'refund', v_sum,
            jsonb_build_object('manual', true, 'note', nullif(trim(coalesce(p_note, '')), '')),
            v_pay.id, 'ok', now());
    return 'manual';
  end if;

  select nullif(trim(grow_token), '') into v_token
    from public.profiles where id = v_pay.user_id;

  if v_token is null then
    v_token := nullif(trim(coalesce(v_pay.transaction_token, '')), '');
  end if;

  if v_token is null then
    raise exception 'missing Grow transaction token — mark as manual refund instead';
  end if;

  perform private.send_billing_action(
    v_pay.user_id, 'refund', v_sum,
    jsonb_build_object(
      'transactionId', v_pay.transaction_id,
      'transactionToken', v_token,
      'refundSum', v_sum,
      'note', nullif(trim(coalesce(p_note, '')), '')
    ),
    null, v_pay.id
  );
  return 'sent';
end;
$$;

revoke all on function public.admin_refund_payment(uuid, numeric, text, boolean) from public, anon;
grant execute on function public.admin_refund_payment(uuid, numeric, text, boolean) to authenticated;

-- When Grow reports refund ok without adjustment_id, still stamp the payment.
create or replace function public.grow_action_result(p_action_id uuid, p_ok boolean, p_response jsonb default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_act public.billing_actions%rowtype;
begin
  update public.billing_actions
     set status       = case when p_ok then 'ok' else 'failed' end,
         error        = case when p_ok then null
                             else coalesce(nullif(p_response ->> 'err', ''), nullif(p_response ->> 'message', ''), left(coalesce(p_response::text, 'Grow error'), 500)) end,
         response     = p_response,
         completed_at = now()
   where id = p_action_id
  returning * into v_act;
  if not found then
    return;
  end if;

  if v_act.action = 'refund' then
    if v_act.adjustment_id is not null then
      update public.billing_adjustments
         set status      = case when p_ok then 'done' else 'failed' end,
             payment_id  = coalesce(v_act.payment_id, payment_id),
             resolved_at = now()
       where id = v_act.adjustment_id;
    end if;
    if p_ok and v_act.payment_id is not null then
      update public.subscription_payments
         set refunded_sum = coalesce(v_act.sum, refunded_sum, sum),
             refunded_at = coalesce(refunded_at, now())
       where id = v_act.payment_id;
    end if;
  elsif v_act.action = 'update_sum' and not p_ok and v_act.adjustment_id is not null then
    update public.billing_adjustments
       set status = 'failed', resolved_at = now()
     where id = v_act.adjustment_id and status = 'scheduled';
  elsif v_act.action = 'cancel_debit' and p_ok then
    update public.subscription_cancellations
       set handled_at = now()
     where user_id = v_act.user_id and handled_at is null;
  end if;
end;
$$;

-- ── Help chat log (support tab) ──────────────────────────────────────────────
create or replace function public.admin_list_help_chat(p_limit int default 50)
returns table (
  id bigint,
  user_id uuid,
  email text,
  full_name text,
  question text,
  source text,
  matched text,
  answer text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.assert_app_admin();
  return query
  select h.id, h.user_id, p.email, p.full_name, h.question, h.source, h.matched, h.answer, h.created_at
    from public.help_chat_log h
    left join public.profiles p on p.id = h.user_id
   order by h.created_at desc
   limit greatest(1, least(coalesce(p_limit, 50), 200));
end;
$$;

revoke all on function public.admin_list_help_chat(int) from public, anon;
grant execute on function public.admin_list_help_chat(int) to authenticated;

-- Allow admins to read help chat via RPC only (table stays locked to insert-own).

-- ── App admins management (system tab) ───────────────────────────────────────
create or replace function public.admin_list_app_admins()
returns table (user_id uuid, email text, full_name text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.assert_app_admin();
  return query
  select a.user_id, u.email::text, p.full_name, a.created_at
    from private.app_admins a
    left join auth.users u on u.id = a.user_id
    left join public.profiles p on p.id = a.user_id
   order by a.created_at;
end;
$$;

create or replace function public.admin_add_app_admin(p_email text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform private.assert_app_admin();
  select id into v_id from auth.users where lower(email) = lower(trim(p_email)) limit 1;
  if v_id is null then
    raise exception 'user not found for email';
  end if;
  insert into private.app_admins (user_id) values (v_id) on conflict (user_id) do nothing;
  return v_id;
end;
$$;

create or replace function public.admin_remove_app_admin(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_app_admin();
  if p_user_id = auth.uid() then
    raise exception 'cannot remove yourself';
  end if;
  delete from private.app_admins where user_id = p_user_id;
end;
$$;

revoke all on function public.admin_list_app_admins() from public, anon;
revoke all on function public.admin_add_app_admin(text) from public, anon;
revoke all on function public.admin_remove_app_admin(uuid) from public, anon;
grant execute on function public.admin_list_app_admins() to authenticated;
grant execute on function public.admin_add_app_admin(text) to authenticated;
grant execute on function public.admin_remove_app_admin(uuid) to authenticated;
