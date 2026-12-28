-- Outreach trigger and notes on CTRM deals (20261376090100_outreach_deal_fields.sql).
-- The two columns default to '', keep their length limits, and follow the
-- existing deal policies: whoever can edit the deal can edit them, a viewer
-- cannot, another company cannot see them. Fictional companies only.
begin;
\ir _fixtures.sql

insert into public.accounts (id, type, name, reference) values
  ('c7600000-0000-4000-8000-0000000000a1', 'ctrm_prospect', 'Saltmarsh Grain Trading', 'AC-09-27601');
insert into public.ctrm_deals (id, account_id, stage, next_action, next_action_date) values
  ('c7610000-0000-4000-8000-0000000000d1', 'c7600000-0000-4000-8000-0000000000a1', 'identified', 'Find the head of trading', current_date + 3);

select pg_temp.expect(
  (select outreach_trigger = '' and outreach_notes = '' from public.ctrm_deals where id = 'c7610000-0000-4000-8000-0000000000d1'),
  'a deal starts with an empty outreach trigger and notes');
select pg_temp.expect(
  (select count(*) from information_schema.columns
     where table_schema = 'public' and table_name = 'ctrm_deals'
       and column_name in ('outreach_trigger', 'outreach_notes') and is_nullable = 'NO') = 2,
  'both columns are not null');

-- A manager edits them through the normal deal update.
select pg_temp.login('manager');
update public.ctrm_deals
   set outreach_trigger = 'Opened a Dubai grain desk in November', outreach_notes = 'Ask how they reconcile physical and paper positions today.'
 where id = 'c7610000-0000-4000-8000-0000000000d1';
select pg_temp.expect(
  (select outreach_trigger from public.ctrm_deals where id = 'c7610000-0000-4000-8000-0000000000d1') = 'Opened a Dubai grain desk in November',
  'a manager can set the outreach trigger');
select pg_temp.expect(
  pg_temp.fails($$update public.ctrm_deals set outreach_trigger = repeat('x', 1001) where id = 'c7610000-0000-4000-8000-0000000000d1'$$),
  'the trigger is limited to 1000 characters');
select pg_temp.expect(
  pg_temp.fails($$update public.ctrm_deals set outreach_notes = repeat('x', 4001) where id = 'c7610000-0000-4000-8000-0000000000d1'$$),
  'the notes are limited to 4000 characters');
select pg_temp.expect(
  not pg_temp.fails($$update public.ctrm_deals set outreach_notes = repeat('x', 4000) where id = 'c7610000-0000-4000-8000-0000000000d1'$$),
  'exactly 4000 characters of notes is fine');
update public.ctrm_deals set outreach_notes = 'Ask how they reconcile physical and paper positions today.'
 where id = 'c7610000-0000-4000-8000-0000000000d1';

-- A viewer reads but cannot change them.
reset role;
select pg_temp.login('viewer');
update public.ctrm_deals set outreach_trigger = 'changed by viewer' where id = 'c7610000-0000-4000-8000-0000000000d1';
reset role;
select pg_temp.expect(
  (select outreach_trigger from public.ctrm_deals where id = 'c7610000-0000-4000-8000-0000000000d1') = 'Opened a Dubai grain desk in November',
  'a viewer cannot change the outreach trigger');

-- Another company sees nothing of the deal.
select pg_temp.login('b_admin');
select pg_temp.expect(
  (select count(*) from public.ctrm_deals where id = 'c7610000-0000-4000-8000-0000000000d1') = 0,
  'another company cannot see the deal or its outreach notes');
update public.ctrm_deals set outreach_notes = 'changed by another company' where id = 'c7610000-0000-4000-8000-0000000000d1';
reset role;
select pg_temp.expect(
  (select outreach_notes from public.ctrm_deals where id = 'c7610000-0000-4000-8000-0000000000d1') = 'Ask how they reconcile physical and paper positions today.',
  'another company cannot change the outreach notes');

rollback;
