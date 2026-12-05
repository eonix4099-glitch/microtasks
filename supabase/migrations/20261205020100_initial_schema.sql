create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null unique,
  full_name text not null,
  mpesa_phone text not null default '',
  county text not null default 'Nairobi County',
  domain text not null default 'NLP & Swahili QA',
  role text not null default 'worker' check (role in ('worker', 'moderator', 'admin')),
  permissions jsonb not null default '["tasks:work","credits:buy","payouts:request","referrals:share"]'::jsonb,
  account_status text not null default 'active' check (account_status in ('active', 'suspended', 'banned')),
  status_reason text,
  suspended_until timestamptz,
  balance_status text not null default 'authenticated' check (balance_status in ('authenticated', 'suspended', 'under_review')),
  balance_hold_reason text,
  warning_count integer not null default 0 check (warning_count >= 0),
  credit_balance integer not null default 6 check (credit_balance >= 0),
  wallet_kes numeric(12, 2) not null default 0 check (wallet_kes >= 0),
  referral_code text not null unique,
  referred_by text,
  referral_earned_usd numeric(10, 2) not null default 0 check (referral_earned_usd >= 0),
  last_login_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.task_catalog (
  code text primary key,
  title text not null,
  domain text not null,
  payout_kes numeric(10, 2) not null check (payout_kes > 0 and payout_kes <= 500),
  est_minutes integer not null default 3 check (est_minutes > 0),
  prompt text not null,
  writing_guidance text not null,
  options jsonb not null check (jsonb_typeof(options) = 'array'),
  rules jsonb not null check (jsonb_typeof(rules) = 'array'),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.task_catalog
  (code, title, domain, payout_kes, est_minutes, prompt, writing_guidance, options, rules)
values
  (
    '5f8d0d55b54764421b7156c4',
    'Quick Consumer Poll: Mobile Money App Preferences',
    'Surveys & Research',
    59,
    3,
    'Short Consumer Study (3 mins): Which feature matters most when sending daily M-Pesa or mobile wallet transfers in Kenya?',
    'In at least 70 words, explain why your chosen mobile money feature matters in everyday Kenyan transactions (e.g., matatu fares, merchant tills, or family transfers) and compare it briefly against the other options.',
    '["Instant Transaction Speed","Low / Zero Transfer Fees","Clear Till & Paybill History","Offline USSD Reliability"]'::jsonb,
    '["Answer honestly based on your personal mobile banking habits.","Ensure a single primary preference is selected before submitting.","Confirm your 70+ word rationale reflects East African consumer context."]'::jsonb
  ),
  (
    '5f8d0d55b54764421b7156c5',
    'Swahili-English Code-Switch Intent Tagging',
    'NLP & Swahili QA',
    65,
    3,
    'Utterance: "Niaje bro, nitumie hiyo float kwa M-Pesa kabla sijaingia matatu ya Rongai." — Identify the primary user intent.',
    'In at least 70 words, break down the Sheng and Kiswahili keywords ("nitumie", "float", "kwa M-Pesa", "matatu ya Rongai") and explain why your selected intent tag is accurate while ruling out the distractors.',
    '["Peer-to-Peer Money Transfer","Matatu Fare Inquiry","Airtime Top-Up Request","Merchant Till Payment"]'::jsonb,
    '["Preserve Sheng and Kiswahili lexical nuance without literal over-translation.","Verify mobile money context (float kwa M-Pesa) is accurately mapped.","Confirm zero personally identifiable phone numbers appear in your written response."]'::jsonb
  ),
  (
    '5f8d0d55b54764421b7156c6',
    'Lipa Na M-Pesa Till Slip Total Verification',
    'Document OCR',
    52,
    3,
    'Receipt Snippet: "TILL 849201 • NAIVAS WESTLANDS • SUBTOTAL: 1,420.00 • VAT 16%: 227.20 • TOTAL PAID: KES 1,647.20" — Verify OCR arithmetic.',
    'In at least 70 words, document your step-by-step audit of the subtotal, 16% VAT calculation, till number formatting, and final KES total to verify the receipt OCR output.',
    '["Exact Match (KES 1,647.20)","Subtotal Mismatch","Missing Till Number","Illegible Currency Symbol"]'::jsonb,
    '["Verify 16% VAT calculation matches Kenyan eTIMS receipt rounding.","Confirm the 6-digit Lipa Na M-Pesa Buy Goods Till number is intact.","Ensure KES currency prefix is properly normalized in your audit."]'::jsonb
  )
on conflict (code) do nothing;

create table if not exists public.user_alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  alert_type text not null check (alert_type in ('warning', 'suspension', 'ban', 'balance_hold', 'info')),
  severity text not null default 'medium' check (severity in ('low', 'medium', 'high', 'critical')),
  title text not null,
  message text not null,
  issued_by text not null default 'admin',
  acknowledged_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.admin_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor text not null default 'admin',
  target_user_id uuid references public.profiles (id) on delete set null,
  action text not null,
  details_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.task_unlocks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  task_code text not null references public.task_catalog (code),
  credits_spent integer not null default 2 check (credits_spent > 0),
  unlocked_at timestamptz not null default now(),
  unique (user_id, task_code)
);

create table if not exists public.task_submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  task_code text not null references public.task_catalog (code),
  task_title text not null,
  domain text not null,
  selected_option text not null,
  written_justification text not null,
  word_count integer not null check (word_count >= 70),
  payout_kes numeric(10, 2) not null check (payout_kes > 0),
  status text not null default 'Credited',
  submitted_at timestamptz not null default now(),
  unique (user_id, task_code)
);

create table if not exists public.paystack_transactions (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  user_id uuid not null references public.profiles (id) on delete cascade,
  credits_purchased integer not null check (credits_purchased >= 50),
  discount_percent integer not null default 0 check (discount_percent in (0, 10, 20)),
  amount_usd numeric(10, 2) not null,
  amount_kes numeric(10, 2) not null,
  amount_subunits bigint not null check (amount_subunits > 0),
  status text not null default 'pending' check (status in ('pending', 'success', 'failed')),
  channel text,
  paid_at timestamptz,
  raw_payload jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.payout_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  mpesa_phone text not null,
  amount_kes numeric(10, 2) not null check (amount_kes >= 100),
  status text not null default 'Processing' check (status = 'Processing'),
  external_batch_note text,
  requested_at timestamptz not null default now()
);

create or replace function public.create_profile_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  metadata jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  insert into public.profiles (id, email, full_name, mpesa_phone, county, domain, referral_code, referred_by)
  values (
    new.id,
    coalesce(nullif(new.email, ''), 'phone-' || new.id::text || '@phone.invalid'),
    coalesce(nullif(metadata->>'full_name', ''), 'New KaziPulse User'),
    coalesce(metadata->>'mpesa_phone', ''),
    coalesce(nullif(metadata->>'county', ''), 'Nairobi County'),
    coalesce(nullif(metadata->>'domain', ''), 'NLP & Swahili QA'),
    'KP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
    nullif(upper(metadata->>'referral_code'), '')
  )
  on conflict (id) do update set email = excluded.email;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.create_profile_for_auth_user();

alter table public.profiles enable row level security;
alter table public.task_catalog enable row level security;
alter table public.user_alerts enable row level security;
alter table public.admin_audit_logs enable row level security;
alter table public.task_unlocks enable row level security;
alter table public.task_submissions enable row level security;
alter table public.paystack_transactions enable row level security;
alter table public.payout_requests enable row level security;

drop policy if exists "Users can view their profile" on public.profiles;
create policy "Users can view their profile"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()));
drop policy if exists "Users can update their profile" on public.profiles;
create policy "Users can update their profile"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

drop policy if exists "Authenticated users can view active tasks" on public.task_catalog;
create policy "Authenticated users can view active tasks"
  on public.task_catalog for select to authenticated
  using (is_active);

drop policy if exists "Users can view their alerts" on public.user_alerts;
create policy "Users can view their alerts"
  on public.user_alerts for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists "Users can acknowledge their alerts" on public.user_alerts;
create policy "Users can acknowledge their alerts"
  on public.user_alerts for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "Users can view their unlocks" on public.task_unlocks;
create policy "Users can view their unlocks"
  on public.task_unlocks for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists "Users can view their submissions" on public.task_submissions;
create policy "Users can view their submissions"
  on public.task_submissions for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists "Users can view their payments" on public.paystack_transactions;
create policy "Users can view their payments"
  on public.paystack_transactions for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists "Users can view their payouts" on public.payout_requests;
create policy "Users can view their payouts"
  on public.payout_requests for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists "Admins can view audit logs" on public.admin_audit_logs;
create policy "Admins can view audit logs"
  on public.admin_audit_logs for select to authenticated
  using (exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  ));

grant select on public.profiles, public.task_catalog, public.user_alerts,
  public.admin_audit_logs, public.task_unlocks, public.task_submissions,
  public.paystack_transactions, public.payout_requests to authenticated;
grant update (full_name, mpesa_phone, county, domain) on public.profiles to authenticated;
grant update (acknowledged_at) on public.user_alerts to authenticated;

create or replace function public.unlock_task(p_user_id uuid, p_task_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  profile_row public.profiles%rowtype;
  unlocked boolean;
begin
  select * into profile_row from public.profiles where id = p_user_id for update;
  if not found then raise exception using message = 'USER_NOT_FOUND'; end if;
  if profile_row.account_status = 'banned' then raise exception using message = 'ACCOUNT_BANNED'; end if;
  if profile_row.account_status = 'suspended'
     and (profile_row.suspended_until is null or profile_row.suspended_until > now()) then
    raise exception using message = 'ACCOUNT_SUSPENDED';
  end if;
  if not (profile_row.permissions ? 'tasks:work') then
    raise exception using message = 'PERMISSION_REVOKED';
  end if;
  if not exists (select 1 from public.task_catalog where code = p_task_code and is_active) then
    raise exception using message = 'TASK_NOT_FOUND';
  end if;

  select exists (
    select 1 from public.task_unlocks where user_id = p_user_id and task_code = p_task_code
  ) into unlocked;
  if unlocked then
    return jsonb_build_object('alreadyUnlocked', true, 'creditBalance', profile_row.credit_balance);
  end if;
  if profile_row.credit_balance < 2 then
    raise exception using message = 'INSUFFICIENT_CREDITS';
  end if;

  update public.profiles set credit_balance = credit_balance - 2 where id = p_user_id
  returning * into profile_row;
  insert into public.task_unlocks (user_id, task_code, credits_spent) values (p_user_id, p_task_code, 2);
  return jsonb_build_object('alreadyUnlocked', false, 'creditBalance', profile_row.credit_balance);
end;
$$;

create or replace function public.submit_task(
  p_user_id uuid,
  p_task_code text,
  p_selected_option text,
  p_written_justification text,
  p_checked_rule_count integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  profile_row public.profiles%rowtype;
  task_row public.task_catalog%rowtype;
  words integer;
begin
  select * into profile_row from public.profiles where id = p_user_id for update;
  if not found then raise exception using message = 'USER_NOT_FOUND'; end if;
  if profile_row.account_status = 'banned' then raise exception using message = 'ACCOUNT_BANNED'; end if;
  if profile_row.account_status = 'suspended'
     and (profile_row.suspended_until is null or profile_row.suspended_until > now()) then
    raise exception using message = 'ACCOUNT_SUSPENDED';
  end if;
  if not (profile_row.permissions ? 'tasks:work') then
    raise exception using message = 'PERMISSION_REVOKED';
  end if;

  select * into task_row from public.task_catalog where code = p_task_code and is_active;
  if not found then raise exception using message = 'TASK_NOT_FOUND'; end if;
  if not exists (
    select 1 from public.task_unlocks where user_id = p_user_id and task_code = p_task_code
  ) then raise exception using message = 'TASK_NOT_UNLOCKED'; end if;
  if exists (
    select 1 from public.task_submissions where user_id = p_user_id and task_code = p_task_code
  ) then raise exception using message = 'TASK_ALREADY_SUBMITTED'; end if;
  if not (task_row.options ? p_selected_option) then
    raise exception using message = 'INVALID_TASK_OPTION';
  end if;

  words := case
    when nullif(trim(coalesce(p_written_justification, '')), '') is null then 0
    else cardinality(regexp_split_to_array(trim(p_written_justification), '\s+'))
  end;
  if words < 70 then raise exception using message = 'MINIMUM_WORD_COUNT'; end if;
  if p_checked_rule_count is distinct from jsonb_array_length(task_row.rules) then
    raise exception using message = 'QA_RULES_INCOMPLETE';
  end if;

  insert into public.task_submissions (
    user_id, task_code, task_title, domain, selected_option,
    written_justification, word_count, payout_kes
  ) values (
    p_user_id, task_row.code, task_row.title, task_row.domain, p_selected_option,
    trim(p_written_justification), words, task_row.payout_kes
  );
  update public.profiles set wallet_kes = wallet_kes + task_row.payout_kes
  where id = p_user_id returning * into profile_row;

  return jsonb_build_object(
    'wordCount', words,
    'creditedKES', task_row.payout_kes,
    'user', jsonb_build_object(
      'id', profile_row.id, 'email', profile_row.email,
      'credit_balance', profile_row.credit_balance, 'wallet_kes', profile_row.wallet_kes
    )
  );
end;
$$;

create or replace function public.request_payout(
  p_user_id uuid,
  p_amount_kes numeric,
  p_mpesa_phone text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  profile_row public.profiles%rowtype;
  payout_row public.payout_requests%rowtype;
begin
  select * into profile_row from public.profiles where id = p_user_id for update;
  if not found then raise exception using message = 'USER_NOT_FOUND'; end if;
  if profile_row.account_status <> 'active' then raise exception using message = 'ACCOUNT_INACTIVE'; end if;
  if profile_row.balance_status <> 'authenticated' then raise exception using message = 'BALANCE_SUSPENDED'; end if;
  if not (profile_row.permissions ? 'payouts:request') then
    raise exception using message = 'PERMISSION_REVOKED';
  end if;
  if p_amount_kes < 100 then raise exception using message = 'MINIMUM_PAYOUT'; end if;
  if p_amount_kes > profile_row.wallet_kes then raise exception using message = 'INSUFFICIENT_BALANCE'; end if;
  if p_mpesa_phone !~ '^\+254[17][0-9]{8}$' then raise exception using message = 'INVALID_PHONE'; end if;

  update public.profiles set wallet_kes = wallet_kes - p_amount_kes
  where id = p_user_id returning * into profile_row;
  insert into public.payout_requests (user_id, mpesa_phone, amount_kes)
  values (p_user_id, p_mpesa_phone, p_amount_kes)
  returning * into payout_row;

  return jsonb_build_object(
    'payout', to_jsonb(payout_row),
    'user', jsonb_build_object(
      'id', profile_row.id, 'email', profile_row.email,
      'credit_balance', profile_row.credit_balance, 'wallet_kes', profile_row.wallet_kes
    )
  );
end;
$$;

create or replace function public.admin_update_balance(
  p_user_id uuid,
  p_balance_status text,
  p_reason text,
  p_adjust_kes_delta numeric,
  p_adjust_credits_delta integer
)
returns public.profiles
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  profile_row public.profiles%rowtype;
  next_status text;
  reason_text text := nullif(trim(coalesce(p_reason, '')), '');
begin
  select * into profile_row from public.profiles where id = p_user_id for update;
  if not found then raise exception using message = 'USER_NOT_FOUND'; end if;
  next_status := coalesce(p_balance_status, profile_row.balance_status);
  if next_status not in ('authenticated', 'suspended', 'under_review') then
    raise exception using message = 'INVALID_BALANCE_STATUS';
  end if;
  if profile_row.wallet_kes + coalesce(p_adjust_kes_delta, 0) < 0
     or profile_row.wallet_kes + coalesce(p_adjust_kes_delta, 0) > 9999999999.99
     or profile_row.credit_balance::bigint + coalesce(p_adjust_credits_delta, 0)::bigint < 0
     or profile_row.credit_balance::bigint + coalesce(p_adjust_credits_delta, 0)::bigint > 2147483647 then
    raise exception using message = 'INVALID_BALANCE_ADJUSTMENT';
  end if;

  update public.profiles
  set balance_status = next_status,
      balance_hold_reason = case
        when next_status = 'authenticated' then null
    else coalesce(reason_text, profile_row.balance_hold_reason, 'Balance held pending QA verification.')
      end,
      wallet_kes = wallet_kes + coalesce(p_adjust_kes_delta, 0),
      credit_balance = credit_balance + coalesce(p_adjust_credits_delta, 0)
  where id = p_user_id
  returning * into profile_row;
  return profile_row;
end;
$$;

create or replace function public.fulfill_paystack_deposit(p_reference text, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  tx public.paystack_transactions%rowtype;
  profile_row public.profiles%rowtype;
  paid_amount bigint;
begin
  select * into tx from public.paystack_transactions
  where reference = p_reference for update;
  if not found then raise exception using message = 'UNKNOWN_TRANSACTION'; end if;

  if tx.status = 'success' then
    select * into profile_row from public.profiles where id = tx.user_id;
    return jsonb_build_object('alreadyProcessed', true, 'user', to_jsonb(profile_row));
  end if;
  if tx.status <> 'pending' then raise exception using message = 'TRANSACTION_NOT_PENDING'; end if;

  begin
    paid_amount := (p_payload->>'amount')::bigint;
  exception when others then
    raise exception using message = 'INVALID_PAYMENT_AMOUNT';
  end;

  if p_payload->>'reference' is distinct from p_reference
     or p_payload->>'status' is distinct from 'success'
     or p_payload->>'currency' is distinct from 'KES'
     or paid_amount is null
     or paid_amount <= 0
     or paid_amount <> tx.amount_subunits then
    raise exception using message = 'PAYMENT_DETAILS_MISMATCH';
  end if;

  select * into profile_row
  from public.profiles
  where id = tx.user_id
  for update;
  if not found then raise exception using message = 'USER_NOT_FOUND'; end if;
  if profile_row.credit_balance::bigint + tx.credits_purchased::bigint > 2147483647 then
    raise exception using message = 'INVALID_BALANCE_ADJUSTMENT';
  end if;

  update public.paystack_transactions
  set status = 'success',
      channel = nullif(p_payload->>'channel', ''),
      paid_at = coalesce((p_payload->>'paid_at')::timestamptz, now()),
      raw_payload = jsonb_build_object(
        'reference', p_reference,
        'status', p_payload->>'status',
        'currency', p_payload->>'currency',
        'amount', paid_amount,
        'channel', p_payload->>'channel',
        'transactionId', p_payload->>'id',
        'paidAt', p_payload->>'paid_at'
      )
  where id = tx.id;

  update public.profiles set credit_balance = credit_balance + tx.credits_purchased
  where id = tx.user_id returning * into profile_row;
  return jsonb_build_object(
    'alreadyProcessed', false,
    'creditsAdded', tx.credits_purchased,
    'user', to_jsonb(profile_row)
  );
end;
$$;

revoke all on function public.unlock_task(uuid, text) from public, anon, authenticated;
revoke all on function public.submit_task(uuid, text, text, text, integer) from public, anon, authenticated;
revoke all on function public.request_payout(uuid, numeric, text) from public, anon, authenticated;
revoke all on function public.admin_update_balance(uuid, text, text, numeric, integer) from public, anon, authenticated;
revoke all on function public.fulfill_paystack_deposit(text, jsonb) from public, anon, authenticated;
grant execute on function public.unlock_task(uuid, text) to service_role;
grant execute on function public.submit_task(uuid, text, text, text, integer) to service_role;
grant execute on function public.request_payout(uuid, numeric, text) to service_role;
grant execute on function public.admin_update_balance(uuid, text, text, numeric, integer) to service_role;
grant execute on function public.fulfill_paystack_deposit(text, jsonb) to service_role;

-- After creating and confirming an owner account, grant it administrative access:
-- update public.profiles set role = 'admin' where email = 'owner@example.com';
