update public.task_catalog
set payout_kes = round(
  least(
    5.00::numeric,
    greatest(
      0.50::numeric,
      0.50::numeric
        + ((payout_kes / 130.00 - 0.10) / 2.90) * (5.00 - 0.50)
    )
  ) * 130.00
);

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
  if profile_row.account_status = 'banned' then
    raise exception using message = 'ACCOUNT_BANNED';
  end if;
  if profile_row.account_status = 'suspended'
     and (profile_row.suspended_until is null or profile_row.suspended_until > now()) then
    raise exception using message = 'ACCOUNT_SUSPENDED';
  end if;
  if profile_row.balance_status <> 'authenticated' then raise exception using message = 'BALANCE_SUSPENDED'; end if;
  if not (profile_row.permissions ? 'payouts:request') then
    raise exception using message = 'PERMISSION_REVOKED';
  end if;
  if p_amount_kes < 2600 then raise exception using message = 'MINIMUM_PAYOUT'; end if;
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
