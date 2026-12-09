alter table public.profiles
  add column if not exists payout_option_id text,
  add column if not exists payout_destination_fields jsonb not null default '{}'::jsonb;
