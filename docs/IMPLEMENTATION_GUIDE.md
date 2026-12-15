# Teiln — Step-by-step implementation guide

> Companion to [PRODUCTION_READINESS_PLAN.md](./PRODUCTION_READINESS_PLAN.md).
> Phase 0 decisions are locked. Do not reopen architecture while executing this guide.
> **Rule:** do not start a step until the previous step's exit gate is green.

**Critical path:** Step 0 (test harness) → Step 1 (money math) → Steps 2–8 (Supabase is the source of truth) → Steps 9–12 (billing, OCR, demo) → Steps 13–16 (ship) → Steps 17–18 (legal and launch).

Rough effort remains **6–9 weeks** for one developer. Estimates below are working days, not calendar days.

---

## How to work each step

Every step below has the same shape:

1. **Outcome** — what is true when the step is done.
2. **Touch** — files and systems to change. Do not widen the diff.
3. **Do** — the implementation order inside the step.
4. **Tests** — write or extend these in the same change. A step with no failing-then-passing test is not done.
5. **Exit gate** — commands that must pass before the next step.

Do not combine steps to "save time". The current app fails silently (localStorage source of truth, UUID mismatches, open RLS, fake OCR). Mixing those fixes hides which layer is still wrong.

### Test layers used in this guide

| Layer | Tool | What it proves | When it runs |
|---|---|---|---|
| Unit | Vitest | Pure logic: cents, splits, debt simplification, invite token parsing, billing signature adapter | Every commit |
| Component | Vitest + React Testing Library | A control cannot set tier, reset quota, or call Gemini from the client | Every commit |
| Database | pgTAP via `supabase test db` | RLS: no cross-group read/write, `tier` not client-writable, invite RPC | Against local Supabase, in CI |
| Edge | Deno tests under `supabase/functions/**` | JWT, quota, MIME/size, no fake receipt, webhook signature | CI, and locally with `supabase functions serve` |
| E2E | Playwright against local Supabase or staging | Two browsers see the same expense; logout clears caches; demo makes no writes | CI on `main`; manual before launch |
| Static | `tsc`, ESLint, bundle grep | No seed data, `password123`, debug globals, or Supabase URL override in `dist/` | CI, both production and demo builds |

Local Supabase (`supabase start`) is the default test backend. Staging is only for the pre-launch smoke in Step 18. Never point tests at production.

---

## Step 0 — Test harness and repo hygiene

**Phase:** before Phase 1 feature work. **Depends on:** nothing. **Estimate:** 1–2 days.

**Outcome:** `npm test`, `npm run lint`, and `npm run typecheck` exist and pass on the current code. The app still behaves as the prototype. No persistence rewrite yet.

**Touch:**

- [package.json](../package.json) — name `teiln`, version `0.1.0`; move `vite`, `@vitejs/plugin-react`, `@tailwindcss/vite`, `tailwindcss`, `autoprefixer` to `devDependencies`.
- Pick **one** lockfile. Keep `package-lock.json` if the team uses npm; delete `bun.lock` in the same commit (or the reverse — do not keep both).
- Add `vitest`, `@vitejs/plugin-react` is already present, plus `jsdom`, `@testing-library/react`, `@testing-library/jest-dom`, `eslint`, `typescript-eslint`, `prettier`.
- [tsconfig.json](../tsconfig.json) — do **not** flip `"strict": true` in this step. Add a separate `tsconfig.strict.json` later (Step 14). Turning strict on now fails across [DataContext.tsx](../src/context/DataContext.tsx), [GroupDetails.tsx](../src/components/GroupDetails.tsx), and [LanguageContext.tsx](../src/context/LanguageContext.tsx) and blocks the critical path.
- `vite.config.ts` — add a `test` block (jsdom, `src/**/*.test.ts`).
- `.github/workflows/ci.yml` — lint, typecheck, unit test only. Deploy jobs come in Step 15.

**Do:**

1. Add scripts: `typecheck` (`tsc --noEmit`), `lint`, `test`, `test:watch`. Keep `lint` as ESLint; stop overloading it to mean `tsc`.
2. Add one smoke test so CI has something to run: `src/lib/debtSimplification.test.ts` can be a placeholder that imports `calculateBalances` and asserts it returns an object. Real cases land in Step 1.
3. Ignore `coverage/` and Playwright output in `.gitignore`.

**Tests:**

- `npm run typecheck` exits 0 (current baseline; `strict` still off).
- `npm test` exits 0.
- CI workflow runs those two jobs on pull requests.

**Exit gate:** `npm run typecheck && npm test` passes locally and on CI. Application behavior unchanged.

---

## Step 1 — Money in integer cents, with tests first

**Phase:** 1 (correctness). **Depends on:** Step 0. **Estimate:** 2 days.

**Outcome:** balances and splits are computed in integer cents. The UI still shows decimals. Database columns are **not** migrated yet — this step only changes the pure calculation path and the types the UI will pass into it.

**Why first:** [debtSimplification.ts](../src/lib/debtSimplification.ts) rounds with `Math.round(x * 100) / 100` after float math. A 3-way split of `10.00` can drift. Every later RLS and E2E test should assert cents, not floats.

**Touch:**

- New `src/lib/money.ts`: `toCents`, `fromCents`, `formatMoney`, `splitEqualCents`, `sumCents`.
- [src/lib/debtSimplification.ts](../src/lib/debtSimplification.ts) — accept cents. Dust rule: remainder cents go to the payer (or the first member — pick one and test it). Threshold for "settled" is `0` cents, not `0.01`.
- [src/types/index.ts](../src/types/index.ts) — add `amount_cents: number` alongside `amount` temporarily. Do not delete `amount` until Step 5, or the localStorage prototype breaks mid-migration.

**Do:**

1. Write the tests in the next section **before** changing the algorithm. They should fail on the current float implementation for at least the 3-way split case.
2. Implement `splitEqualCents(totalCents, n)` so `sum(parts) === totalCents` always.
3. Keep a display adapter so existing components can keep calling format helpers. Do not rewrite [GroupDetails.tsx](../src/components/GroupDetails.tsx) in this step beyond swapping the balance call if the signature changes.

**Tests** (`src/lib/money.test.ts`, `src/lib/debtSimplification.test.ts`):

| Case | Assert |
|---|---|
| `0.1 + 0.2` dollars | `toCents` path equals `30`, never `29` or `31` from float residue |
| Equal split of 100 cents across 3 people | parts are `34, 33, 33` (or a documented order) and sum to `100` |
| Equal split of 1 cent across 3 people | sum is `1`; no negative part |
| Expense paid by A, split A/B equally, then B settles | both net balances are `0` |
| Two expenses and one partial settlement | sum of all net balances is `0` |
| Missing `splits` | equal split across `memberIds`, sum still equals the expense |
| Empty member list | does not throw; returns zeros |
| Amount `0` | no simplified debt row |

**Exit gate:** `npm test` green. No UI copy change. No Supabase writes.

---

## Step 2 — Supabase projects, CLI, and empty migration chain

**Phase:** 1. **Depends on:** Step 0. Can overlap with Step 1. **Estimate:** 1 day, plus account setup.

**Outcome:** `supabase/` is in the repo. `supabase start` boots a local stack. Staging uses the existing Ireland project, and a separate production project exists in an EU region to be decided. No tables yet beyond the migration files you are about to add.

**Touch:**

- `supabase/config.toml` (from `supabase init`).
- `supabase/migrations/` — empty until Step 3, but the folder exists.
- `.env.example` — only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Remove `SUPABASE_SERVICE_ROLE_KEY` from any client example. Service role stays in Supabase Edge Function secrets, never in Vite env.
- GitHub environments: `staging`, `production`. Production deploy requires a reviewer (wired in Step 15).

**Do:**

1. Confirm the existing Ireland project is the intended staging project and create a separate production project in the chosen EU region. Sign the Supabase DPA before production data exists; you can sign it now.
2. Install the Supabase CLI. Link local CLI to **staging** by default. Never `supabase link` production on a laptop without a written reason.
3. Enable leaked-password protection and email confirmations on both projects. Custom SMTP is Step 16; the default mailer is acceptable until then for staging only.
4. Auth redirect URLs: `http://localhost:5173`, `http://127.0.0.1:54321` (local), and later `https://teiln.app`. Do not add wildcard redirects.

**Tests:**

- `supabase start` then `supabase status` shows API and DB healthy.
- A throwaway SQL file is **not** committed. Schema changes only land as migrations from Step 3 on.
- CI job `supabase db lint` (or `supabase start` + `supabase test db` once Step 3 exists). Until Step 3, the gate is "CLI starts".

**Exit gate:** another developer can clone the repo, run `supabase start`, and get an empty local database. Staging project id is recorded in the GitHub `staging` environment, not in git.

---

## Step 3 — Canonical schema migration

**Phase:** 1. **Depends on:** Steps 1 and 2. **Estimate:** 2 days.

**Outcome:** one migration creates the full schema. The commented SQL in [src/lib/supabase.ts](../src/lib/supabase.ts) and the README SQL block are no longer sources of truth. Client code still uses localStorage until Step 5 — this step is database only.

**Touch:** `supabase/migrations/<timestamp>_init.sql` only. Do not hand-edit the hosted SQL editor.

**Tables** (all PKs `uuid` default `gen_random_uuid()`, except `profiles.id` which is `auth.users.id`):

| Table | Notes |
|---|---|
| `profiles` | `id`, `email`, `full_name`, `avatar_url`, `created_at`. **No `tier` column.** Tier is derived in Step 10. |
| `groups` | `name`, `description`, `base_currency`, `created_by`, `is_archived`, `budget_limit_cents`, `category_icon`, `created_at`. No `invite_token` column on the row the client can select — tokens live in `group_invites`. |
| `group_invites` | `group_id`, `token_hash` (store hash, not the raw token), `expires_at`, `revoked_at`, `created_by`. |
| `group_members` | unique `(group_id, user_id)`, `role` check `admin` or `member`. |
| `expenses` | `amount_cents integer not null check (amount_cents >= 0)`, `currency` must equal the group's `base_currency` (trigger or check via function). |
| `expense_splits` | `amount_cents integer`, check sum trigger: splits for an expense sum to `expenses.amount_cents`. |
| `settlements` | `amount_cents integer check (amount_cents > 0)`. |
| `messages` | existing message types. |
| `reactions` | `target_type` check, unique `(target_id, target_type, user_id, emoji)` if one reaction per emoji per user is the product rule. |
| `milestones` | as in [src/types/index.ts](../src/types/index.ts). |
| `recurring_expenses` | `amount_cents`, `frequency`, `next_run_date`, `status`. Client must not be able to insert generated child expenses that skip the cron later — document that child rows are inserted by the cron function in Step 12. |
| `settlement_requests` | status check `pending`, `settled`, `declined`. |
| `subscriptions` | columns from the plan: `user_id`, `provider`, `provider_customer_id`, `provider_subscription_id`, `plan`, `status`, `current_period_end`. No client policies that allow insert/update. |
| `receipt_scans` | `user_id`, `created_at`, `status`. Used for quota. No image bytes. |

Also:

- `handle_new_user()` trigger: insert `profiles` from `auth.users`.
- Indexes on every `group_id`, plus `expenses(group_id, date)` and `messages(group_id, created_at)`.
- Enable Realtime for `expenses`, `messages`, `settlements`, `settlement_requests` only. Do not add `subscriptions` to the realtime publication.

**Tests** (pgTAP, `supabase/tests/schema.test.sql`):

- Every table above exists.
- `expenses.amount_cents` rejects `-1` and rejects a numeric/float insert if the column is integer.
- Split-sum trigger rejects an expense whose splits do not add up.
- `profiles` has no `tier` column (`information_schema.columns`).
- Inserting a second `group_members` row for the same pair fails on the unique constraint.

**Exit gate:** `supabase db reset` applies the migration cleanly. pgTAP schema tests pass. README SQL and the comment block in `supabase.ts` are deleted or replaced with a pointer to `supabase/migrations` — do that in this step so nobody pastes the old `USING (true)` policies.

---

## Step 4 — Strict RLS and invite RPC

**Phase:** 1. **Depends on:** Step 3. **Estimate:** 2–3 days.

**Outcome:** an authenticated user can only read and write rows in groups they belong to. Anonymous users have the same restriction (membership), not a bypass. Joining requires `join_group(token)` and never a client insert into `group_members` for a group you are not already in.

**Touch:** new migration `..._rls.sql`. No frontend yet.

**Do:**

1. `enable row level security` on every table in Step 3. Force RLS for table owners too (`force row level security`) so the SQL editor role you use in tests does not accidentally bypass policies. Tests use `set request.jwt.claim.sub` or `supabase.auth.signIn`, not the superuser, when asserting denial.
2. Replace `is_group_member` with:

   - `language sql`
   - `security definer`
   - `set search_path = ''`
   - fully qualified `public.group_members`
   - execute granted to `authenticated`, not `anon` for direct checks; `anon` has no policies.

3. Policies, minimum set:

   - `profiles`: select where `id = auth.uid()` **or** the profile id is a member of a group you share. Do not use `using (true)`. Update: own row, column grant excludes nothing sensitive because `tier` does not exist. Revoke update on any future privileged column.
   - `groups`: select/update if member. Insert if `created_by = auth.uid()` and the user is not anonymous (`auth.jwt() ->> 'is_anonymous'` is distinct from `'true'`). Delete: admin only, or disallow delete and use `is_archived`.
   - `group_members`: select if you are a member of that group. Insert/delete **not** granted to the client. Membership changes go through RPCs.
   - Child tables (`expenses`, `expense_splits`, `settlements`, `messages`, `reactions`, `milestones`, `recurring_expenses`, `settlement_requests`): select/insert/update/delete only if `is_group_member(group_id, auth.uid())`. For splits, join through `expenses` so a split cannot be attached to another group's expense.
   - `subscriptions`, `receipt_scans`, `group_invites`: **no** policies for `authenticated` or `anon`. Access only through `security definer` RPCs.

4. RPCs:

   - `create_group(...)` — inserts group, invite (returns the raw token **once**), and admin membership, in one transaction.
   - `join_group(raw_token text)` — hashes the token, checks not expired/revoked, inserts membership, returns the group id. Rejects if already a member (idempotent success is acceptable; document which).
   - `rotate_invite(group_id)` — admin only; revokes previous tokens.
   - `current_plan(user_id uuid default auth.uid())` — reads `subscriptions`, returns `free` if none. `security definer`, `search_path = ''`, and it must refuse to return another user's plan unless `user_id = auth.uid()`.

5. Grant `execute` on these RPCs to `authenticated` only.

**Tests** (`supabase/tests/rls.test.sql`), run as three roles: `anon`, user A, user B. Seed users with `auth.users` inserts in the test transaction, not with the service key from the app.

| # | Action | Expected |
|---|---|---|
| 1 | `anon` selects `expenses` | 0 rows, or permission denied — either is fine if no data leaks; assert zero rows of another group's data |
| 2 | User A selects user B's group expenses | 0 rows |
| 3 | User A inserts an expense into user B's group | error |
| 4 | User A updates a profile row to smuggle a tier-like column | column does not exist; update of another profile fails |
| 5 | User A calls `join_group` with a wrong token | error, no membership row |
| 6 | User A calls `join_group` with a valid token | membership row, and test 2 now returns the expense |
| 7 | User A calls `join_group` with an expired token | error |
| 8 | User A inserts into `subscriptions` | error |
| 9 | User A selects `group_invites` | 0 rows (token hashes are not client-readable) |
| 10 | Anonymous user who has not joined selects `groups` | 0 rows |
| 11 | Member inserts an expense whose `paid_by_user_id` is not a member | error (add this check in the policy or a trigger) |
| 12 | Split amounts that do not sum to the expense | error (trigger from Step 3 still holds under RLS) |

**Exit gate:** `supabase test db` passes. A manual check with two users in the Supabase dashboard matches tests 2 and 6. Frontend still on localStorage — that is expected.

---

## Step 5 — Data layer: Supabase is the source of truth

**Phase:** 1. **Depends on:** Steps 1 and 4. **Estimate:** 5–7 days. This is the largest step. Split it into the sub-steps below and do not skip ahead to billing.

**Outcome:** [DataContext.tsx](../src/context/DataContext.tsx) no longer persists domain data in `localStorage`. Creating an expense inserts into Postgres. A second client in the same group sees it through Realtime. IDs are UUIDs from the database, never `grp_${Date.now()}`.

**Touch:**

- New `src/lib/db/` modules: `groups.ts`, `expenses.ts`, `settlements.ts`, `messages.ts`, `mappers.ts`. One function per RPC or table. Components do not call `supabase.from` directly.
- [src/context/DataContext.tsx](../src/context/DataContext.tsx) becomes a thin cache over those modules. If the file stays over ~400 lines after extraction, that is a follow-up in Step 14, not a reason to stop.
- [src/App.tsx](../src/App.tsx) and [src/components/InviteMemberModal.tsx](../src/components/InviteMemberModal.tsx) — invite links are `/?invite=<raw token>` only. Delete `name`, `curr`, and `budget` query params. Those parameters are the spoofing path.
- [src/lib/supabase.ts](../src/lib/supabase.ts) — client constructed only from `import.meta.env.VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Delete `getStoredCredentials` localStorage override in this step (the UI modal goes away in Step 7; the read path must die here so Step 5 cannot be pointed at an attacker project).

**Sub-steps (in order):**

1. **Mappers and cents.** DB rows use `amount_cents`. Map to the UI type in one place. Reject any code path that sends `grp_` or `exp_` ids (unit test the mapper).
2. **Read path.** On login, load groups for `auth.uid()` via RLS. Remove the seed-data fallback in production (`import.meta.env.DEV` may still load nothing — seed moves to the demo build in Step 11).
3. **Write path, online only.** `createGroup`, `addExpense`, `deleteExpense`, `sendMessage`, settlements, milestones, reactions, settlement requests. Each awaits the Supabase call and surfaces the error. Delete the fire-and-forget `.then()` that swallows errors.
4. **Realtime.** One channel per open group: `postgres_changes` on the four published tables, filtered by `group_id`. Unsubscribe on group change and on logout.
5. **Offline queue (after 1–4 work).** Queue writes in IndexedDB (not localStorage) when `navigator.onLine` is false. Replay on `online`. Do not cache Supabase GET responses in the service worker — that fix is Step 13, but do not add new Cache Storage writes here either.

**Tests:**

Unit:

- Mapper drops unknown id prefixes and throws if `amount_cents` is missing.
- Invite URL builder returns only `origin + /?invite= + token`. A test fails if `name=` or `curr=` appears.
- Offline queue replays in order and drops a write after a confirmed ack (fake client).

Integration (Vitest against local Supabase, two clients, real JWTs from `supabase.auth.signUp` in the test):

- User A `create_group`, user B `join_group`, user A inserts an expense, user B's subscription callback fires with that expense within 5 seconds.
- User B cannot insert into user A's other group (error propagated, not swallowed).
- Reload: user B still sees the expense (it came from Postgres, not memory).

Component:

- The group create handler does not write `teiln_expenses` to `localStorage`. Spy on `localStorage.setItem` and fail if the key is `teiln_groups`, `teiln_expenses`, `teiln_settlements`, `teiln_messages`, `teiln_reactions`, `teiln_milestones`, `teiln_recurring_expenses`, or `teiln_settlement_requests`.

**Exit gate:** the two-client integration test passes. Manual check on two browsers against `supabase start` matches the go-live item "two users see the same expenses". `localStorage` domain keys are gone.

The local database-level collaboration test can be run separately from the unit suite.
With the local stack already running and the Supabase CLI installed, use PowerShell:

```powershell
$status = supabase status --output-format json | ConvertFrom-Json
$env:SUPABASE_TEST_URL = $status.API_URL
$env:SUPABASE_TEST_ANON_KEY = $status.ANON_KEY
$env:SUPABASE_TEST_SERVICE_ROLE_KEY = $status.SERVICE_ROLE_KEY
try {
  npm run test:integration
} finally {
  Remove-Item Env:SUPABASE_TEST_URL, Env:SUPABASE_TEST_ANON_KEY, Env:SUPABASE_TEST_SERVICE_ROLE_KEY -ErrorAction SilentlyContinue
}
```

The test only accepts `http://127.0.0.1:54321`, creates and removes temporary
users and groups, and uses the local service role solely for fixture setup and
cleanup. Keep its credentials private and never point it at staging or production.
This test exercises Supabase APIs and Realtime, not the current prototype UI.

---

## Step 6 — Auth: Supabase only

**Phase:** 1. **Depends on:** Step 5 (logout must clear the new cache). **Estimate:** 3 days.

**Outcome:** [AuthContext.tsx](../src/context/AuthContext.tsx) is a wrapper around `supabase.auth`. Local secure mode is gone. `switchUser` is gone. Password reset only works with a recovery session.

**Touch:**

- [src/context/AuthContext.tsx](../src/context/AuthContext.tsx)
- Delete [src/lib/authSecurity.ts](../src/lib/authSecurity.ts) once nothing imports it.
- [src/components/ConvertGuestModal.tsx](../src/components/ConvertGuestModal.tsx) — guest upgrade calls `supabase.auth.updateUser` / `linkIdentity`, then the profile trigger keeps the same `id` so expenses stay attached.
- Auth email template: handle `PASSWORD_RECOVERY` by routing to a reset screen that calls `updateUser({ password })` and never `resetPassword(email, newPassword)` with a client-supplied email.

**Do:**

1. Remove from the context value: `switchUser`, `updateSubscriptionTier`. Tier comes from `current_plan()` (Step 4). Callers in [UpgradeModal.tsx](../src/components/UpgradeModal.tsx) will break — leave the modal showing prices but the confirm button disabled until Step 10. Do not keep a client setter "temporarily".
2. `login` / `signup` call Supabase and return the error message from Auth, not a local user list.
3. `loginAnonymously` uses `signInAnonymously`. Enable anonymous sign-ins in config, and CAPTCHA (Cloudflare Turnstile or hCaptcha) before the anonymous call in production. Staging can use the test CAPTCHA secret.
4. `logout` calls `supabase.auth.signOut()`, clears the in-memory data cache, deletes the offline queue database, and unregisters nothing yet (service worker cache purge is Step 13 — still delete app-owned IndexedDB here).
5. Gate any remaining `console.debug` of sessions behind `import.meta.env.DEV`.

**Tests:**

- Unit: `resetPassword` exported function does not exist, or if a wrapper remains, it throws unless `session.user` is in recovery (mock the client).
- Unit: `logout` calls the cache-clear function (inject a fake).
- Integration: sign up user, insert expense, `updateUser` is N/A for permanent users; for guests, anonymous sign-in, join group, add expense, `updateUser({ email, password })`, sign in again, expense still has the same `paid_by_user_id`.
- Component: no rendered string `password123`. Grep test over `src/` fails the build if that string appears outside `src/demo/` (demo folder does not exist yet — so it must not appear at all after this step).

**Exit gate:** integration guest-link test passes. Searching the production source for `switchUser`, `authSecurity`, and `password123` returns nothing.

---

## Step 7 — Delete the Express server, debug back doors, and production seed

**Phase:** 1. **Depends on:** Steps 5 and 6. **Estimate:** 1–2 days.

**Outcome:** `npm run dev` is Vite only. There is no `/api/groups` and no `/api/scan-receipt`. Production users never see seed groups.

**Touch:**

- Delete [server.ts](../server.ts).
- Remove dependencies: `express`, `dotenv`, `@google/genai`, `tsx`, `@types/express`. Gemini returns in Step 9 as an Edge Function, not as a frontend dependency.
- Scripts: `dev` = `vite`, `start` removed, `preview` = `vite preview`.
- Delete or stop shipping: [SupabaseSetupModal.tsx](../src/components/SupabaseSetupModal.tsx), token inspector in [AuthStateIndicator.tsx](../src/components/AuthStateIndicator.tsx), `window.verifySupabaseAuth`.
- [src/data/seedData.ts](../src/data/seedData.ts) — move the file to `src/demo/seedData.ts` but do not import it from the production graph. Step 11 wires the demo flag. Until then, nothing imports it. That is intentional: production must run with an empty account, not Tahoe sample data.
- [vite.config.ts](../vite.config.ts) — remove the Express proxy assumption. Dev server port can stay 5173.

**Tests:**

- `npm run build` succeeds.
- Static grep test (Vitest or a small node script in `scripts/assert-prod-bundle.mjs`, run in CI after build):

  Forbidden in `dist/`: `password123`, `tahoe_magic_2026`, `verifySupabaseAuth`, `teiln_supabase_url`, `gemini-3.8-flash`, `aistudio-build`, `/api/scan-receipt`, `/api/groups`.

- `npm run dev` serves the SPA without port 3000 Express. A fetch to `/api/groups` 404s (Vite does not implement it).

**Exit gate:** forbidden-string script passes on `npm run build`. `package.json` has no `express` or `@google/genai`. Phase 1 go-live items that are code (not hosting) are done except Realtime, which Step 5 already covered.

---

## Step 8 — Phase 1 regression pass

**Phase:** 1 close-out. **Depends on:** Step 7. **Estimate:** 1 day.

**Outcome:** a written record that Phase 1 exit criteria passed. No new features.

**Tests (all must be green in one CI run):**

- `npm test`
- `supabase test db`
- Two-client integration test
- Forbidden-string scan on `dist/`

Manual script (record results in the PR, do not automate yet):

1. Two browsers, two users, one group, add expense, other browser updates without reload.
2. Third user, not a member, cannot open that group by guessing the UUID.
3. Invite link without the token does not create a group from URL name/currency params.
4. Logout, then Application tab: no `teiln_expenses` key.

**Exit gate:** PR labeled `phase-1` merged. Do not start Paddle work on a branch that still has localStorage expenses.

---

## Step 9 — Receipt scan Edge Function

**Phase:** 2. **Depends on:** Step 8. **Estimate:** 2–3 days.

**Outcome:** the browser posts the image to `scan-receipt` with the user JWT. The function checks quota, calls Gemini, and returns parsed fields or a structured error. It never returns a fake receipt.

**Touch:**

- `supabase/functions/scan-receipt/index.ts`
- Secrets: `GEMINI_API_KEY`, `GEMINI_MODEL` (no model id in source).
- [src/components/ReceiptScannerModal.tsx](../src/components/ReceiptScannerModal.tsx) and the scan call in [AddExpenseModal.tsx](../src/components/AddExpenseModal.tsx) — `supabase.functions.invoke`, not `fetch('/api/scan-receipt')`.
- Delete client quota logic from the UI in Step 10 together with billing; in this step, **stop trusting** [receiptScanQuota.ts](../src/lib/receiptScanQuota.ts). The function inserts into `receipt_scans` on success only.

**Do:**

1. Verify JWT with the Supabase auth context (`Authorization` bearer). Reject missing or anonymous users if the product rule is "guests cannot scan" — recommended, because guests have no durable quota identity you want to bill. Document that choice in the function comment.
2. Reject bodies over 5 MB and MIME types outside `image/jpeg`, `image/png`, `image/webp`.
3. Rate limit: count `receipt_scans` for this user in the last hour; cap free tier (for example 5/month — match the current product numbers in `receiptScanQuota.ts` so behavior does not silently change).
4. Timeout the Gemini call. One retry on 429/503. On failure return `{ error: 'scan_failed' }` with HTTP 502. No `success: true`, no `confidenceScore: 0.95`, no random merchant.
5. Do not write the image to Storage. Do not log the image or the raw model text at info level.
6. UI: on `scan_failed`, show manual entry. Remove the "Reset Scan Count" button in this step even if the rest of quota UI waits for Step 10.

**Tests** (Deno, mock `fetch` to Gemini):

| Case | Expected |
|---|---|
| No `Authorization` | 401 |
| Body 6 MB | 413 |
| `text/html` payload | 415 |
| Quota row count already at cap | 429, Gemini not called |
| Gemini HTTP 500 | 502, body has `scan_failed`, body has no `items` array of invented lines |
| Gemini timeout | 502, same shape |
| Valid image and under quota | 200, one `receipt_scans` row, amounts returned as integer cents |

Component test: scanner error state renders the manual form and does not call `updateSubscriptionTier`.

**Exit gate:** Deno tests pass in CI (`supabase functions serve` is optional locally). A live call with a bad key shows the error UI, not a sample grocery list.

---

## Step 10 — Billing webhook and derived tier

**Phase:** 2. **Depends on:** Steps 4 and 8. Can overlap with Step 9 after Step 8. **Estimate:** 3 days.

**Outcome:** the client cannot change plan. Paddle (sandbox) or a Creem stand-in calls `billing-webhook`. The function verifies the signature and upserts `subscriptions`. The UI reads `current_plan()`.

**Touch:**

- `supabase/functions/billing-webhook/index.ts`
- `src/lib/billing/provider.ts` — interface `createCheckout(plan)`, `parseWebhook(headers, rawBody)`.
- `src/lib/billing/paddle.ts` — first implementation. Creem is a second file later, not a rewrite.
- [UpgradeModal.tsx](../src/components/UpgradeModal.tsx) — button opens the provider overlay; it does not call a tier setter.
- Delete [src/lib/receiptScanQuota.ts](../src/lib/receiptScanQuota.ts) once Step 9 enforces quota. Scan UI asks the Edge Function and displays `remaining` from the response.

**Do:**

1. Start the Paddle vendor application in parallel (it needs the legal pages from Step 17). Use **sandbox** keys until Step 18.
2. Webhook reads the **raw** body for HMAC. Reject if the signature header is missing or stale (timestamp tolerance, follow the provider docs).
3. Upsert by `provider_subscription_id`. Map provider status to `active`, `trialing`, `past_due`, `canceled`. `current_plan()` returns `pro` or `supporter` only when status is `active` or `trialing` and `current_period_end` is in the future.
4. The function uses the service role. It is not callable with the anon key in a way that writes rows: verify the provider signature **before** any DB write, and do not accept a `user_id` from a query string without it being in the signed payload.

**Tests:**

- Deno: valid sandbox signature fixture upserts a row; tampered body does not change the row; replayed event with the same event id is a no-op (store `processed_webhook_events`).
- pgTAP (already in Step 4): client insert into `subscriptions` fails. Add: `current_plan()` for a user with no row is `free`; with an `active` row is the plan; with `canceled` is `free`.
- Component: Upgrade modal confirm does not reference `updateSubscriptionTier`.
- Playwright (sandbox, can be manual until Step 15): complete a sandbox checkout, reload, UI shows Pro, and a direct `update` on `profiles` is impossible.

**Exit gate:** signature tests pass. Sandbox purchase changes `current_plan()` without any client write to `subscriptions`.

---

## Step 11 — Read-only demo build

**Phase:** 2. **Depends on:** Step 7 (seed already detached). **Estimate:** 2 days.

**Outcome:** `VITE_APP_MODE=demo` produces a bundle that never constructs a Supabase client and never calls Gemini. `VITE_APP_MODE=production` tree-shakes `src/demo/**`.

**Touch:**

- `src/demo/seedData.ts` (moved in Step 7), `src/demo/DemoApp.tsx` or a branch inside the provider.
- `src/vite-env.d.ts` — type `VITE_APP_MODE`.
- Banner component: persistent, links to `https://teiln.app`.
- `index.html` demo build: `<meta name="robots" content="noindex">` via a small Vite plugin or a separate `index.demo.html`. Canonical URL `https://teiln.app`.

**Do:**

1. Dynamic `import()` of demo modules only when `import.meta.env.VITE_APP_MODE === 'demo'`.
2. Mutations: either disabled with "Sign up to save", or applied to a module-level memory store that is not written to IndexedDB. Pick **disabled writes** if that is less code; the plan allows either. Test the choice you ship.
3. Receipt scan in demo returns the bundled sample and labels it as sample data. It must not look like a live OCR success from the production function.
4. No login form, no upgrade checkout script tag.

**Tests:**

- Production build grep: `dist/` does not contain `tahoe_magic_2026` or `src/demo` strings that only exist in seed (use a unique sentinel in the seed file, assert it is absent from the production bundle and present in the demo bundle).
- Demo unit test: the data provider's `addExpense` rejects or no-ops and does not call `fetch` or `supabase.functions.invoke` (mock both and expect zero calls).
- Playwright demo project: load the demo build, click add expense, assert no request whose host is `supabase.co` or `generativelanguage.googleapis.com`.

**Exit gate:** both builds produced by `npm run build` and `npm run build:demo`. Sentinel grep passes both ways.

---

## Step 12 — Recurring expenses via pg_cron

**Phase:** 2. **Depends on:** Steps 3 and 5. **Estimate:** 1–2 days.

**Outcome:** due recurring rows become real `expenses` rows from a scheduled database function. The open client is not what creates them.

**Touch:** migration enabling `pg_cron` and `pg_net` only if needed. Prefer a SQL function `run_due_recurring_expenses()` scheduled every hour. It inserts expenses and splits, advances `next_run_date`, and is `security definer` with `search_path = ''`.

**Do:**

1. Remove the client-side "run due recurring items on load" path from [DataContext.tsx](../src/context/DataContext.tsx) (the block that calls `addExpense` from recurring templates).
2. The function must be idempotent for a given `(recurring_id, next_run_date)` so a double cron tick does not double-charge. Unique index on `expenses(recurring_parent_id, date)` is enough if the date is the run date.
3. Paused rows are skipped.

**Tests (pgTAP):**

- Insert a recurring row due yesterday, call the function, one expense exists, `next_run_date` moved forward, splits sum to `amount_cents`.
- Call the function again immediately: still one expense.
- Paused row: zero expenses.
- Non-member cannot execute the function (`revoke execute from authenticated, anon`).

**Exit gate:** pgTAP green. Opening the app does not create a recurring expense (network log or a test that stubs cron and asserts the client module has no `runDue` export).

---

## Step 13 — Service worker, bundle split, PWA, accessibility

**Phase:** 3. **Depends on:** Step 5 (so you know which responses must not be cached). **Estimate:** 2–3 days.

**Outcome:** the service worker caches only same-origin static assets. Initial JS gzip is under 250 KB. Lighthouse accessibility is not blocked by `user-scalable=no`.

**Touch:**

- [public/sw.js](../public/sw.js) — if the request URL host is not `self`, do not cache. Delete the runtime cache of API responses. Bump cache version so old caches are dropped on activate.
- Register the worker in one place ([src/main.tsx](../src/main.tsx)). Remove the second registration in DataContext.
- Do not call `skipWaiting()` unconditionally. Post a message to the page and show "Update available".
- `React.lazy` for the landing page, chart dashboard, and modals that pull Recharts.
- [index.html](../index.html) — remove `user-scalable=no` and `maximum-scale=1`. Add canonical URL and `og:image`.
- Self-host Outfit, Plus Jakarta Sans, and JetBrains Mono (files under `public/fonts` or a CSS `@font-face` bundle). Remove the Google Fonts `<link>` tags in this step even though the legal section also lists it — it is a GDPR fix and should not wait for Step 17.
- Icons: 192, 512, maskable, `apple-touch-icon`. Update [public/manifest.json](../public/manifest.json).
- Drop the "push notifications" claim in the UI copy, or implement real Web Push. **For v1, drop the claim.** [pushNotifications.ts](../src/lib/pushNotifications.ts) can keep local toasts while the tab is open; do not advertise background push.

**Tests:**

- Unit: a small pure function extracted from the SW fetch decision, or a Playwright test that registers the SW, performs a Supabase request, then `caches.keys()` / `caches.match` does not contain that URL. Playwright is the reliable check.
- Build: `scripts/check-bundle-size.mjs` fails if the entry chunk gzip exceeds 250 KB. Run it in CI.
- Playwright a11y: `@axe-core/playwright` on the landing page and the group screen, no critical violations.
- Grep `dist/index.html` for `fonts.googleapis.com` — must be absent.

**Exit gate:** bundle size script passes, axe critical count is 0 on those two screens, SW test shows no Supabase URL in Cache Storage after logout.

---

## Step 14 — Strict TypeScript, lint, and file splits that are still blocking review

**Phase:** 3. **Depends on:** Step 8 at minimum; better after Step 13 so lazy boundaries are stable. **Estimate:** 2–3 days.

**Outcome:** `strict` is on. ESLint has no unused-var escape hatch for new code. The three largest files are split only where it reduces review risk, not as a drive-by rewrite.

**Do:**

1. Enable `strict` in [tsconfig.json](../tsconfig.json). Fix errors file by file. Do not use `as any` to clear the list.
2. ESLint: `no-explicit-any` as warn for the existing debt, error on new files under `src/lib/db` and `supabase/functions`.
3. Split only if still oversized after Step 5's extraction:
   - [LanguageContext.tsx](../src/context/LanguageContext.tsx) → `src/locales/en.json` and `de.json`.
   - [GroupDetails.tsx](../src/components/GroupDetails.tsx) → tab panels as sibling components.
   - [LandingPage.tsx](../src/components/LandingPage.tsx) → sections.
4. Prettier check in CI.

**Tests:** existing unit, pgTAP, and Playwright suites still pass. No new behavior tests required unless a split changes a prop. Add a locale test: every key in `en.json` exists in `de.json`.

**Exit gate:** `tsc --noEmit` with `strict` true. Locale key test passes.

---

## Step 15 — GitHub Actions: test, build, deploy

**Phase:** 3. **Depends on:** Steps 11 and 14, and a Hetzner VM from Step 16 if the deploy job is included. You can merge the test jobs before the VM exists. **Estimate:** 2 days.

**Outcome:** pull requests cannot merge without the gates below. Production deploy is a manual approval.

**Workflow jobs, in order:**

1. `lint` — ESLint + Prettier.
2. `typecheck` — `tsc --noEmit`.
3. `unit` — Vitest.
4. `db` — `supabase start` and `supabase test db` (or the CLI's CI docker recipe).
5. `functions` — Deno tests for `scan-receipt` and `billing-webhook`.
6. `build` — production and demo. Run forbidden-string and bundle-size scripts on both.
7. `e2e` — Playwright against the preview build plus local Supabase.
8. `deploy-staging` — on `main`, rsync `dist/` to the staging host if you have one; otherwise skip until Step 16 and deploy demo + prod together.
9. `deploy-production` — environment `production` with required reviewer. `supabase db push` to production is a **separate** job, also gated, and it runs before the asset swap only when migrations are backward compatible. Prefer expand/contract migrations so old JS and new SQL overlap during the symlink swap.

**Do:**

- Atomic deploy: rsync to a release directory, then `ln -sfn` the `current` symlink Caddy serves.
- Do not put SSH private keys in the repo. Use GitHub Actions secrets.

**Tests:** the workflow file is the test. A pull request that deletes a pgTAP assertion should fail the `db` job — confirm by opening a draft PR once.

**Exit gate:** a green `main` run with jobs 1–7. Deploy jobs can be added in the same PR as Step 16.

---

## Step 16 — Hetzner, Caddy, mail, observability

**Phase:** 3. **Depends on:** Step 15's build artifacts. **Estimate:** 2 days.

**Outcome:** `https://teiln.app` and `https://demo.teiln.app` serve the two builds. Security headers match the plan. Errors are visible. Auth mail comes from an EU SMTP provider.

**Do:**

1. CX22 in Falkenstein or Nuremberg. Firewall: 22 from an admin IP only, 80 and 443 open. SSH keys only. Unattended upgrades. fail2ban.
2. Caddy sites for both hostnames. SPA fallback to `index.html`. Headers: CSP (script-src self, connect-src self plus the Supabase project URL, frame-src the payment provider), HSTS, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` camera=(self), `frame-ancestors 'none'`.
3. Cache `/assets/*` immutable. Do not cache `index.html` for long.
4. Supabase auth: custom SMTP (Brevo or Mailjet), German and English templates, leaked-password protection, PITR on production.
5. Sentry EU or GlitchTip on the same VM. Uptime check on `/` and on a public Supabase health URL you control (a tiny `status` edge function that does not touch user data).
6. Optional Coolify. It does not change application code.

**Tests:**

- `curl -sI https://teiln.app` shows HSTS and the CSP. Save the headers in the PR.
- securityheaders.com grade A — manual, record the URL.
- Demo host returns `X-Robots-Tag: noindex` or the meta tag from Step 11.
- Send a staging password-reset email and open the link on `teiln.app` (or staging host). It must land on the recovery screen, not the home page with no session.
- Kill the app process if you have one — there should be no Node process. Caddy serves files. Confirm with `ss` / `systemctl status caddy`.

**Exit gate:** both hostnames TLS-valid. Header check recorded. SMTP test email received.

---

## Step 17 — Legal pages and processor list

**Phase:** 4. **Depends on:** Step 16 (pages must be on the real domain for Paddle). **Estimate:** 2–3 days, mostly writing and counsel, not code.

**Outcome:** Impressum, privacy policy, terms, and withdrawal notice are routed in the SPA and linked from the footer and from the upgrade modal. Fonts are already self-hosted (Step 13). DPAs for Hetzner, Supabase, Google, and Paddle or Creem are signed before real receipt images or payments.

**Touch:** `src/pages/legal/*` or equivalent routes. German and English, using the locale files from Step 14.

**Do:**

1. Pages required by the plan: Impressum (DDG §5), Datenschutzerklärung, AGB, Widerrufsbelehrung.
2. Privacy policy lists each processor and states that receipt images are sent to Google only after an in-app consent toggle, are not stored by Teiln after parsing, and are sent via the paid Gemini API tier.
3. Account deletion: an Edge Function or RPC `delete_own_account()` that deletes the auth user (service role) after deleting or anonymizing domain rows. Export: `export_own_data()` returns JSON of the caller's groups, expenses, and messages.
4. Do not add analytics in this step. If you add any later, it is opt-in and self-hosted.

**Tests:**

- Playwright: footer links resolve and are not 404, in EN and DE.
- pgTAP or integration: user A export does not contain user B's expenses.
- Integration: after `delete_own_account`, `auth.uid()` sessions fail and `expenses` rows for that user are gone or detached per the retention rule you wrote down. Write the retention rule in the privacy page **before** coding the delete function so the test matches the page.

**Exit gate:** counsel or you have published the four pages on `teiln.app`. Export/delete tests pass. Paddle reviewer can open them without logging in.

---

## Step 18 — Launch tests

**Phase:** 4. **Depends on:** Steps 9–17. **Estimate:** 2 days plus a soft beta.

**Outcome:** the go-live checklist in the evaluation doc is checked against production-like staging, then production.

Run in this order:

1. **RLS smoke on staging** with a script that uses the anon key only (not the service role): repeat Step 4 cases 1–8 against the hosted project. If this script needs a service key to create fixtures, create fixtures via the Auth admin API in CI and then throw the service key away before the attack section. The attack section must use the anon key.
2. **Webhook:** Paddle sandbox event against staging `billing-webhook`. Confirm `current_plan()`. Then send a forged signature and confirm the plan did not change.
3. **OCR:** one real receipt in staging. Then unset the model secret in a throwaway function deploy and confirm the UI shows failure, not fake line items. Restore the secret.
4. **Load:** a short `k6` or `oha` run against `scan-receipt` with invalid JWTs (expect 401, function not calling Gemini) and against static Caddy (expect no 5xx at the rate you care about). Do not load-test Gemini with real images.
5. **Two phones** on production after the approved deploy: the checklist item at the top of section 5 in the evaluation doc.
6. Soft beta with a few real groups before announcing.

**Exit gate:** every box in section 5 of [PRODUCTION_READINESS_PLAN.md](./PRODUCTION_READINESS_PLAN.md) is checked, with the CI run URL and the staging RLS script output linked from the release PR.

---

## Suggested calendar

| Week | Steps | You can demo |
|---|---|---|
| 1 | 0, 1, 2, 3 | Unit tests for money; local database resets cleanly |
| 2 | 4, start 5 | pgTAP denies cross-group reads |
| 3 | finish 5, 6 | Two browsers, one expense, realtime |
| 4 | 7, 8, 9 | No Express; scan fails honestly |
| 5 | 10, 11, 12 | Sandbox checkout sets plan; demo build has no network writes |
| 6 | 13, 14, 15 | CI green including bundle grep |
| 7 | 16, 17 | teiln.app with legal pages and headers |
| 8 | 18 | Soft beta |

Weeks 7–8 slip if Paddle review is slow. That wait is why the Paddle application starts in Step 10, not Step 18.

---

## What not to do

- Do not keep Express "just for OCR" while rewriting data. That preserves the unauthenticated Gemini bill (evaluation item 1.3).
- Do not paste a second schema into the README. Migrations are the only DDL.
- Do not fix RLS by using the service role in the browser.
- Do not turn on `strict` in Step 0.
- Do not split [GroupDetails.tsx](../src/components/GroupDetails.tsx) before Step 5. You would refactor code that is about to move.
- Do not store receipt images "for debugging".
- Do not deploy production from a laptop with `supabase db push`. Step 15's protected environment is the only production path.

---

## Definition of done (whole plan)

All of the following are true, and each has a test named in this guide:

- Two users on different devices see the same expense without reloading (Step 5 integration, repeated in Step 18).
- pgTAP: no cross-group read or write, including anonymous (Step 4).
- Plan changes only through the signed webhook (Steps 4 and 10).
- `server.ts` is gone; Edge Functions reject missing JWTs (Steps 7 and 9).
- Production `dist/` grep is clean (Steps 7 and 11).
- Scan failure is explicit; quota is a `receipt_scans` count (Step 9).
- Service worker cache has no Supabase responses after logout (Step 13).
- Demo build performs no network writes (Step 11).
- CI jobs 1–7 green; Lighthouse performance, PWA, and accessibility at least 90 on the landing page (run during Step 16 and record scores).
- Caddy headers grade A (Step 16).
- Legal pages, self-hosted fonts, signed DPAs (Steps 13 and 17).
- PITR, error monitoring, uptime, staging project (Steps 2 and 16).
