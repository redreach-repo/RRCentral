# Two step sign in: recovery when a phone is lost

HighMast asks admins, managers and Sales for a 6 digit code from an authenticator app after the password (`app/src/lib/twoStep.ts`, `TWO_STEP_ROLES`). From Phase 1C the database also checks it: HR, payroll, ledger, field access log, API keys and webhooks need a finished two step session (`rr_aal2_ok()`, migration `20261358090000`). Supabase Auth keeps the authenticator secret. HighMast never stores or logs it.

## Someone else lost their phone (an admin can still sign in)

1. Sign in yourself with your own code.
2. Settings, Two step sign in. Next to the person, click **Reset**, and give a reason (for example "lost phone").
3. Their authenticator is removed and they are signed out everywhere. At their next sign in they scan a new QR code.
4. The reset is written to the audit log (`auth.mfa_factors`, `two_step_reset`).

Admins cannot reset their own two step here. The reset needs the admin's own session to be at two step (aal2). This uses the `manage-auth-user` Edge Function, which must be deployed with this change.

## The only admin lost their phone

The app cannot help here, on purpose: anyone with just the password must not be able to switch two step off. Recovery goes through the Supabase account that owns the project, which has its own sign in and its own two step.

1. Sign in to https://supabase.com/dashboard and open the HighMast project.
2. Authentication, Users. Find your email, open the user, and remove the MFA factor (or delete the factor in the user's "MFA" section).
   If the dashboard does not show that option, open SQL Editor and run, with your own email:
   ```sql
   delete from auth.mfa_factors
   where user_id = (select id from auth.users where lower(email) = lower('you@redreach.ae'));
   ```
3. Sign in to HighMast again with your password and set up a new authenticator.
4. Optional: in SQL Editor check that you have one verified factor again:
   ```sql
   select f.factor_type, f.status, f.created_at
   from auth.mfa_factors f join auth.users u on u.id = f.user_id
   where lower(u.email) = lower('you@redreach.ae');
   ```

### Keep this path open
- Keep the Supabase account's own two step recovery codes somewhere safe (a password manager or a printed copy in the office).
- Add a second Supabase organisation owner if possible.
- Add a second HighMast admin. Then the steps in the first section work for either of you, and maker-checker can be switched on.

### Emergency switch
If the database check itself blocks work (for example a session claim problem after a Supabase change), an admin who can still sign in can untick "Database requires finished two step sign in" in Settings. If nobody can, run this in the Supabase SQL Editor:
```sql
update public.tenant_security_settings set require_aal2 = false;
```
Switch it back on once the cause is fixed. The app still asks for the code either way.

## Tested
`supabase/tests/modules/phase1bc_security_settings_test.sql` checks the database side on local Postgres 16: no HR rows without two step, staff unaffected, AI connector keys not blocked, the settings change needs an admin at two step. The dashboard and SQL steps above use standard Supabase Auth tables. They have not been run against the live project from here.
