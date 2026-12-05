create table if not exists public.referrals (
  referrer_id uuid not null references public.profiles (id) on delete cascade,
  referred_id uuid primary key references public.profiles (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'verified')),
  bonus_usd numeric(10, 2) not null default 5.00 check (bonus_usd >= 0),
  created_at timestamptz not null default now(),
  verified_at timestamptz,
  unique (referrer_id, referred_id)
);

alter table public.referrals enable row level security;

drop policy if exists "Users can view their referrals" on public.referrals;
create policy "Users can view their referrals"
on public.referrals for select
to authenticated
using (
  referrer_id = (select auth.uid())
  or referred_id = (select auth.uid())
);

grant select on public.referrals to authenticated;

create or replace function public.create_profile_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  metadata jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  input_referral_code text := nullif(upper(trim(metadata->>'referral_code')), '');
  valid_referral_code text;
begin
  if input_referral_code is not null then
    select referral_code into valid_referral_code
    from public.profiles
    where referral_code = input_referral_code
    limit 1;
  end if;

  insert into public.profiles (id, email, full_name, mpesa_phone, county, domain, referral_code, referred_by)
  values (
    new.id,
    coalesce(nullif(new.email, ''), 'phone-' || new.id::text || '@phone.invalid'),
    coalesce(nullif(metadata->>'full_name', ''), 'New KaziPulse User'),
    coalesce(metadata->>'mpesa_phone', ''),
    coalesce(nullif(metadata->>'county', ''), 'Nairobi County'),
    coalesce(nullif(metadata->>'domain', ''), 'NLP & Swahili QA'),
    'KP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
    valid_referral_code
  )
  on conflict (id) do update set email = excluded.email;

  if valid_referral_code is not null then
    insert into public.referrals (referrer_id, referred_id)
    select p.id, new.id
    from public.profiles p
    where p.referral_code = valid_referral_code
      and p.id <> new.id
    on conflict do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.create_profile_for_auth_user();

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
  referral_row public.referrals%rowtype;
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

  select * into referral_row
  from public.referrals
  where referred_id = tx.user_id
    and status = 'pending'
  for update;

  if found then
    update public.referrals
    set status = 'verified', verified_at = now()
    where referrer_id = referral_row.referrer_id
      and referred_id = referral_row.referred_id;

    update public.profiles
    set referral_earned_usd = least(referral_earned_usd + referral_row.bonus_usd, 50.00)
    where id = referral_row.referrer_id;
  end if;

  return jsonb_build_object(
    'alreadyProcessed', false,
    'creditsAdded', tx.credits_purchased,
    'user', to_jsonb(profile_row)
  );
end;
$$;

revoke all on function public.fulfill_paystack_deposit(text, jsonb) from public, anon, authenticated;
grant execute on function public.fulfill_paystack_deposit(text, jsonb) to service_role;
