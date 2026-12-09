alter table public.profiles
  add column if not exists country text,
  add column if not exists wallet_usd numeric(12, 2);

update public.profiles
set wallet_usd = round(wallet_kes / 130.00, 2),
    wallet_kes = round(round(wallet_kes / 130.00, 2) * 130.00, 2)
where wallet_usd is null;

alter table public.profiles
  alter column wallet_usd set default 0,
  alter column wallet_usd set not null;

alter table public.task_catalog
  add column if not exists payout_usd numeric(10, 2);

update public.task_catalog
set payout_usd = round(payout_kes / 130.00, 2)
where payout_usd is null;

alter table public.task_catalog
  alter column payout_usd set not null;

alter table public.task_submissions
  add column if not exists payout_usd numeric(10, 2);

update public.task_submissions
set payout_usd = round(payout_kes / 130.00, 2)
where payout_usd is null;

alter table public.task_submissions
  alter column payout_usd set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_wallet_usd_nonnegative'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_wallet_usd_nonnegative check (wallet_usd >= 0);
  end if;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'task_catalog_payout_usd_positive'
      and conrelid = 'public.task_catalog'::regclass
  ) then
    alter table public.task_catalog
      add constraint task_catalog_payout_usd_positive check (payout_usd > 0);
  end if;
end;
$$;

create or replace function public.sync_task_payout_usd()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    if new.payout_usd is null then
      new.payout_usd := round(new.payout_kes / 130.00, 2);
    end if;
  elsif new.payout_kes is distinct from old.payout_kes or new.payout_usd is null then
    new.payout_usd := round(new.payout_kes / 130.00, 2);
  end if;
  return new;
end;
$$;

drop trigger if exists task_catalog_sync_payout_usd on public.task_catalog;
create trigger task_catalog_sync_payout_usd
before insert or update on public.task_catalog
for each row execute function public.sync_task_payout_usd();

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'task_submissions_payout_usd_positive'
      and conrelid = 'public.task_submissions'::regclass
  ) then
    alter table public.task_submissions
      add constraint task_submissions_payout_usd_positive check (payout_usd > 0);
  end if;
end;
$$;

alter table public.profiles
  alter column county set default '',
  alter column domain set default 'African Language QA';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_country_supported_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_country_supported_check check (
        country is null or country = any (array[
          'Algeria', 'Angola', 'Benin', 'Botswana', 'Burkina Faso', 'Burundi', 'Cabo Verde',
          'Cameroon', 'Central African Republic', 'Chad', 'Comoros', 'Cote d''Ivoire',
          'Democratic Republic of the Congo', 'Djibouti', 'Egypt', 'Equatorial Guinea',
          'Eritrea', 'Eswatini', 'Ethiopia', 'Gabon', 'Gambia', 'Ghana', 'Guinea',
          'Guinea-Bissau', 'Kenya', 'Lesotho', 'Liberia', 'Libya', 'Madagascar', 'Malawi',
          'Mali', 'Mauritania', 'Mauritius', 'Morocco', 'Mozambique', 'Namibia', 'Niger',
          'Nigeria', 'Republic of the Congo', 'Rwanda', 'Sao Tome and Principe', 'Senegal',
          'Seychelles', 'Sierra Leone', 'Somalia', 'South Africa', 'South Sudan', 'Sudan',
          'Tanzania', 'Togo', 'Tunisia', 'Uganda', 'Zambia', 'Zimbabwe'
        ]::text[])
      );
  end if;
end;
$$;

alter table public.payout_requests
  add column if not exists amount_usd numeric(10, 2),
  add column if not exists payout_currency text,
  add column if not exists payout_method text,
  add column if not exists destination_details text;

update public.payout_requests
set amount_usd = round(amount_kes / 130.00, 2),
    payout_currency = coalesce(payout_currency, 'KES'),
    payout_method = coalesce(payout_method, 'Mobile money'),
    destination_details = coalesce(destination_details, mpesa_phone)
where amount_usd is null
   or payout_currency is null
   or payout_method is null
   or destination_details is null;

alter table public.payout_requests
  alter column amount_usd set not null,
  alter column payout_currency set not null,
  alter column payout_method set not null,
  alter column destination_details set not null;

create or replace function public.create_profile_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  metadata jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  input_referral_code text := nullif(upper(trim(metadata->>'referral_code')), '');
  input_country text := nullif(trim(metadata->>'country'), '');
  valid_referral_code text;
begin
  if input_country is null or input_country <> all (array[
    'Algeria', 'Angola', 'Benin', 'Botswana', 'Burkina Faso', 'Burundi', 'Cabo Verde',
    'Cameroon', 'Central African Republic', 'Chad', 'Comoros', 'Cote d''Ivoire',
    'Democratic Republic of the Congo', 'Djibouti', 'Egypt', 'Equatorial Guinea',
    'Eritrea', 'Eswatini', 'Ethiopia', 'Gabon', 'Gambia', 'Ghana', 'Guinea',
    'Guinea-Bissau', 'Kenya', 'Lesotho', 'Liberia', 'Libya', 'Madagascar', 'Malawi',
    'Mali', 'Mauritania', 'Mauritius', 'Morocco', 'Mozambique', 'Namibia', 'Niger',
    'Nigeria', 'Republic of the Congo', 'Rwanda', 'Sao Tome and Principe', 'Senegal',
    'Seychelles', 'Sierra Leone', 'Somalia', 'South Africa', 'South Sudan', 'Sudan',
    'Tanzania', 'Togo', 'Tunisia', 'Uganda', 'Zambia', 'Zimbabwe'
  ]::text[]) then
    raise exception using message = 'INVALID_COUNTRY';
  end if;

  if input_referral_code is not null then
    select referral_code into valid_referral_code
    from public.profiles
    where referral_code = input_referral_code
    limit 1;
  end if;

  insert into public.profiles (
    id, email, full_name, mpesa_phone, county, country, domain, referral_code, referred_by
  )
  values (
    new.id,
    coalesce(nullif(new.email, ''), 'phone-' || new.id::text || '@phone.invalid'),
    coalesce(nullif(metadata->>'full_name', ''), 'New KaziPulse User'),
    coalesce(metadata->>'mpesa_phone', ''),
    coalesce(nullif(metadata->>'county', ''), ''),
    input_country,
    coalesce(nullif(metadata->>'domain', ''), 'African Language QA'),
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

drop function if exists public.request_payout(uuid, numeric, text);

create or replace function public.request_payout(
  p_user_id uuid,
  p_amount_usd numeric,
  p_payout_currency text,
  p_payout_method text,
  p_destination_details text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  profile_row public.profiles%rowtype;
  payout_row public.payout_requests%rowtype;
  amount_kes numeric(10, 2);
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
  if profile_row.country is null then raise exception using message = 'INVALID_COUNTRY'; end if;
  if p_amount_usd is null or p_amount_usd < 20 or p_amount_usd > 769230.76 then
    raise exception using message = 'MINIMUM_PAYOUT';
  end if;
  if p_payout_currency is null or p_payout_currency !~ '^[A-Z]{3}$'
     or p_payout_method is null or p_payout_method not in ('Bank transfer', 'Mobile money', 'Digital wallet', 'Other')
     or length(trim(coalesce(p_destination_details, ''))) < 5
     or length(trim(coalesce(p_destination_details, ''))) > 500 then
    raise exception using message = 'INVALID_PAYOUT_DETAILS';
  end if;

  if p_amount_usd > profile_row.wallet_usd then
    raise exception using message = 'INSUFFICIENT_BALANCE';
  end if;
  amount_kes := round(p_amount_usd * 130.00, 2);

  update public.profiles
  set wallet_usd = wallet_usd - p_amount_usd,
      wallet_kes = round((wallet_usd - p_amount_usd) * 130.00, 2)
  where id = p_user_id returning * into profile_row;
  insert into public.payout_requests (
    user_id, mpesa_phone, amount_kes, amount_usd,
    payout_currency, payout_method, destination_details
  )
  values (
    p_user_id, '', amount_kes, p_amount_usd,
    p_payout_currency, p_payout_method, trim(p_destination_details)
  )
  returning * into payout_row;

  return jsonb_build_object(
    'payout', to_jsonb(payout_row),
    'user', jsonb_build_object(
      'id', profile_row.id, 'email', profile_row.email,
      'credit_balance', profile_row.credit_balance,
      'wallet_usd', profile_row.wallet_usd,
      'wallet_kes', profile_row.wallet_kes
    )
  );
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
  if profile_row.wallet_usd + task_row.payout_usd > 76923076.92 then
    raise exception using message = 'INVALID_BALANCE';
  end if;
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
    written_justification, word_count, payout_kes, payout_usd
  ) values (
    p_user_id, task_row.code, task_row.title, task_row.domain, p_selected_option,
    trim(p_written_justification), words, task_row.payout_kes, task_row.payout_usd
  );
  update public.profiles
  set wallet_usd = wallet_usd + task_row.payout_usd,
      wallet_kes = round((wallet_usd + task_row.payout_usd) * 130.00, 2)
  where id = p_user_id returning * into profile_row;

  return jsonb_build_object(
    'wordCount', words,
    'creditedUSD', task_row.payout_usd,
    'creditedKES', task_row.payout_kes,
    'user', jsonb_build_object(
      'id', profile_row.id, 'email', profile_row.email,
      'credit_balance', profile_row.credit_balance,
      'wallet_usd', profile_row.wallet_usd,
      'wallet_kes', profile_row.wallet_kes
    )
  );
end;
$$;

drop function if exists public.admin_update_balance(uuid, text, text, numeric, integer);

create or replace function public.admin_update_balance(
  p_user_id uuid,
  p_balance_status text,
  p_reason text,
  p_adjust_usd_delta numeric,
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
  next_wallet_usd numeric(12, 2);
begin
  select * into profile_row from public.profiles where id = p_user_id for update;
  if not found then raise exception using message = 'USER_NOT_FOUND'; end if;
  next_status := coalesce(p_balance_status, profile_row.balance_status);
  if next_status not in ('authenticated', 'suspended', 'under_review') then
    raise exception using message = 'INVALID_BALANCE_STATUS';
  end if;
  next_wallet_usd := profile_row.wallet_usd + coalesce(p_adjust_usd_delta, 0);
  if next_wallet_usd < 0
     or next_wallet_usd > 76923076.92
     or profile_row.credit_balance::bigint + coalesce(p_adjust_credits_delta, 0)::bigint < 0
     or profile_row.credit_balance::bigint + coalesce(p_adjust_credits_delta, 0)::bigint > 2147483647 then
    raise exception using message = 'INVALID_BALANCE_ADJUSTMENT';
  end if;

  update public.profiles
  set balance_status = next_status,
      balance_hold_reason = case
        when next_status = 'authenticated' then null
        else coalesce(reason_text, profile_row.balance_hold_reason, 'Balance held pending review.')
      end,
      wallet_usd = wallet_usd + coalesce(p_adjust_usd_delta, 0),
      wallet_kes = round((wallet_usd + coalesce(p_adjust_usd_delta, 0)) * 130.00, 2),
      credit_balance = credit_balance + coalesce(p_adjust_credits_delta, 0)
  where id = p_user_id
  returning * into profile_row;
  return profile_row;
end;
$$;

revoke all on function public.admin_update_balance(uuid, text, text, numeric, integer) from public, anon, authenticated;
grant execute on function public.admin_update_balance(uuid, text, text, numeric, integer) to service_role;

revoke all on function public.request_payout(uuid, numeric, text, text, text) from public, anon, authenticated;
grant execute on function public.request_payout(uuid, numeric, text, text, text) to service_role;

update public.task_catalog
set title = 'Quick Consumer Poll: Mobile Money App Preferences',
    prompt = 'Short Consumer Study (3 mins): Which feature matters most when sending money through a mobile-money or digital-wallet service?',
    writing_guidance = 'In at least 70 words, explain why your chosen transfer feature matters in your everyday financial transactions and compare it briefly against the other options.',
    rules = jsonb_build_array(
      'Answer honestly based on your personal mobile banking habits.',
      'Ensure a single primary preference is selected before submitting.',
      'Confirm your 70+ word rationale reflects your local consumer context.'
    )
where code = '5f8d0d55b54764421b7156c4';

update public.task_catalog
set domain = 'African Language QA',
    prompt = 'Utterance: "Please send the mobile wallet balance before I board the city bus." — Identify the primary user intent.',
    writing_guidance = 'In at least 70 words, explain the key phrases in the utterance and why your selected intent tag is accurate while ruling out the distractors.',
    options = jsonb_build_array('Peer-to-Peer Money Transfer', 'Public Transit Fare Inquiry', 'Airtime Top-Up Request', 'Merchant Payment'),
    rules = jsonb_build_array(
      'Preserve the speaker''s meaning without literal over-translation.',
      'Verify the digital-wallet context is accurately mapped.',
      'Confirm zero personally identifiable phone numbers appear in your written response.'
    )
where code = '5f8d0d55b54764421b7156c5';

update public.task_catalog
set title = 'Receipt Total and Tax Verification',
    prompt = 'Receipt Snippet: "SUBTOTAL: 1,420.00 • TAX: 227.20 • TOTAL PAID: 1,647.20" — Verify the arithmetic and extracted values.',
    writing_guidance = 'In at least 70 words, document your step-by-step audit of the subtotal, tax calculation, and final total to verify the receipt OCR output.',
    options = jsonb_build_array('Exact Match (1,647.20)', 'Subtotal Mismatch', 'Missing Tax Amount', 'Illegible Total'),
    rules = jsonb_build_array(
      'Verify the tax calculation and receipt rounding.',
      'Confirm all receipt reference numbers are intact.',
      'Ensure the total is normalized correctly in your audit.'
    )
where code = '5f8d0d55b54764421b7156c6';

update public.task_catalog
set prompt = 'Product Feedback Study (5 mins): When choosing a mobile savings product or digital banking app, what drives your trust most?',
    writing_guidance = 'Write at least 70 words evaluating the security, interest transparency, and liquidity features that influence your trust in mobile savings products available to you.',
    options = jsonb_build_array('Regulation & Bank Backing', 'Transparent Annual Interest Rate', 'Emergency Withdrawal Flexibility', 'Zero Ledger Maintenance Fees'),
    rules = jsonb_build_array(
      'Evaluate product attributes from an end-user consumer perspective.',
      'Ensure your response reflects products available in your country.',
      'Provide a detailed 70+ word rationale supporting your selection.'
    )
where title like 'Digital Banking & Micro-Savings Product Feedback Form%';

update public.task_catalog
set prompt = 'UX Research Study (6 mins): What is the #1 reason you abandon an online shopping cart?',
    writing_guidance = 'Write at least 70 words describing a real or realistic online checkout friction point, such as delivery fees, payment options, or delivery estimates.',
    options = jsonb_build_array('High Delivery Fee', 'Limited Payment Options', 'Unclear Delivery Window', 'Mandatory Account Creation')
where title like 'E-Commerce Checkout & Delivery Experience Survey%';

update public.task_catalog
set title = regexp_replace(title, '^Comprehensive East African Youth Employment & Remote Work Study', 'African Youth Employment & Remote Work Study'),
    writing_guidance = 'Write at least 70 words analyzing how internet reliability, AI QA training, or cross-border payment options impact remote digital work opportunities across Africa.',
    options = jsonb_build_array('Affordable High-Speed Internet', 'AI Data Annotation & QA Certification', 'Cross-Border Payment Options', 'Laptop / Workstation Financing')
where title like 'Comprehensive East African Youth Employment & Remote Work Study%';

update public.task_catalog
set options = jsonb_build_array('National Health Regulator License Display', 'Hospital / Doctor Referral', 'Established Pharmacy Chain', 'Pharmacist Consultation Quality')
where title like 'Consumer Healthcare & Pharmacy Access Multi-Part Survey%';

update public.task_catalog
set title = regexp_replace(title, '^Sentiment & Context Check: Kenyan Premier League Match Post', 'Sentiment & Context Check: Football Match Post')
where title like 'Sentiment & Context Check: Kenyan Premier League Match Post%';

update public.task_catalog
set title = regexp_replace(title, '^Kiswahili News Headline Fluency & Grammar Audit', 'African Language News Headline Fluency & Grammar Audit'),
    domain = 'African Language QA',
    prompt = 'Sentence: "Wakulima wa eneo hili wamepongeza mpango mpya wa malipo ya moja kwa moja." — Rate standard Kiswahili grammatical fluency.',
    rules = jsonb_build_array(
      'Check noun-class agreement and natural phrasing.',
      'Confirm standard orthography without mixing unrelated dialect features.'
    )
where title like 'Kiswahili News Headline Fluency & Grammar Audit%';

update public.task_catalog
set title = regexp_replace(title, '^KPLC Prepaid Token SMS Field Extraction Check', 'Prepaid Utility Token SMS Field Extraction Check'),
    prompt = 'SMS Text: "METER: 14290881234 • TOKEN: 4829-1049-8821-3304-9102 • UNITS: 42.6 KWH • AMOUNT: 1,200.00" — Validate 20-digit token integrity.',
    writing_guidance = 'Write at least 70 words confirming the meter format, the five 4-digit token blocks, the KWH unit decimal precision, and the stated amount.'
where title like 'KPLC Prepaid Token SMS Field Extraction Check%';

update public.task_catalog
set title = regexp_replace(title, '^Nairobi CBD & Westlands Matatu Stage Pin Verification', 'Urban Transit Stop Pin Verification'),
    prompt = 'Map Pin: A transit stop is shown on the assigned local map. Confirm its accuracy using nearby landmarks and street-level references.',
    writing_guidance = 'Write at least 70 words verifying nearby public landmarks, route signage, and pedestrian boarding safety.',
    rules = jsonb_build_array(
      'Verify the pin aligns with the named intersection.',
      'Confirm the route number matches the available stop signage.'
    )
where title like 'Nairobi CBD & Westlands Matatu Stage Pin Verification%';

update public.task_catalog
set title = regexp_replace(title, '^Swahili Voice Prompt Accent & Clarity Tagging', 'Local Language Voice Prompt Accent & Clarity Tagging'),
    options = jsonb_build_array('Clear Regional / Standard Pronunciation', 'Clear Urban / Rural Accent', 'Background Traffic Noise', 'Clipped Audio Ending')
where title like 'Swahili Voice Prompt Accent & Clarity Tagging%';
