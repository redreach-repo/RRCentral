-- Payments carry the bank reference (Alfred 2026-11-29: "payments recorded
-- with date, amount and bank reference"). The date is payment_log.created_at
-- (set to the day the money arrived) and the amount is already there.
--
-- Access is unchanged. Changes to existing data: none (empty reference on old
-- payments). Safe to re-run.
--
-- To reverse: alter table public.payment_log drop column if exists bank_reference;

set client_min_messages = warning;

alter table public.payment_log add column if not exists bank_reference text not null default '';

comment on column public.payment_log.bank_reference is
  'Bank transfer / cheque reference from the bank statement, e.g. FT26333ABC12.';

notify pgrst, 'reload schema';
