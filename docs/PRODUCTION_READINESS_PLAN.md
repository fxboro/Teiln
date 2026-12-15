# Teiln — Production Readiness Evaluation & Plan

> **Status:** Phase 0 decisions locked (2026-10-25). Phase 1 is underway. On 2026-12-15, the local Supabase database reset applied all three migrations, both pgTAP suites passed (39 checks), and a two-user API/Realtime integration test passed after Realtime initialized. The first run after startup timed out waiting for an event; cold-start reliability remains to be investigated. Neither the prototype UI nor a hosted deployment has passed collaboration verification.
> **Scope:** Supabase schema/RLS migrations and initial DB helpers exist. Project credentials are now environment-only; `DataContext` and `AuthContext` still use prototype paths. Hosted Supabase project provisioning and configuration remain unverified.
> **Execution:** [IMPLEMENTATION_GUIDE.md](./IMPLEMENTATION_GUIDE.md) — ordered steps, each with tests and an exit gate. Do not start a step until the previous gate is green.

**Verdict:** Teiln is a **polished prototype/demo, not a production app yet**. The UI is broad and the build works, but the data, security, and billing layers are mostly simulated on the client. The biggest piece of work is **re-architecting persistence and auth around Supabase**.

| Check | Result |
|---|---|
| `tsc --noEmit` | ✅ Passes (but `strict` mode is off) |
| `vite build` | ✅ Builds. ⚠️ Single JS chunk of **1.47 MB** (385 KB gzip) |
| Typecheck | ✅ `npm run typecheck` passes (but `strict` mode is off) |
| Tests / linter | ✅ 32 unit tests and `npm run lint` pass |
| Supabase migrations / RLS | ⚠️ Local reset and 39 pgTAP checks pass; hosted and two-user verification remain outstanding |
| Supabase projects | ⚠️ Staging and production provisioning and configuration not verified |

---

## 0. Phase 0 decisions ✅

| # | Decision | Choice |
|---|---|---|
| 1 | Backend architecture | **Supabase only.** The Express server is retired. Database, Auth, Realtime, Storage, and Edge Functions (Gemini proxy, payment webhook, cron) all run on Supabase. |
| 2 | Frontend hosting | **Static SPA on Hetzner (primary).** Vercel is an optional alternative or for PR previews only (see 0.2). |
| 3 | Local "Secure Mode" | **Removed from production.** It is replaced by a separate **read-only demo build**. |
| 4 | Payments | **Merchant of Record: Paddle or Creem.** Billing sits behind a provider-agnostic webhook layer, so the choice can be made late. |
| 5 | Region | **EU only.** Use the existing Ireland project for staging; choose the production Supabase region separately. Frontend on Hetzner (Falkenstein / Nuremberg). |

### 0.1 Target architecture

```mermaid
flowchart LR
  U["User browser / PWA"] -->|"static assets"| H["Hetzner VM: Caddy, teiln.app"]
  U -->|"static assets"| D["Hetzner VM: Caddy, demo.teiln.app"]
  U -->|"supabase-js + JWT"| SB["Supabase EU"]
  subgraph SB_GROUP["Supabase project"]
    SB --> PG["Postgres + strict RLS"]
    SB --> RT["Realtime channels"]
    SB --> EF1["Edge Fn: scan-receipt"]
    SB --> EF2["Edge Fn: billing-webhook"]
    SB --> CR["pg_cron: recurring expenses"]
  end
  EF1 --> G["Google Gemini API"]
  P["Paddle or Creem"] -->|"signed webhook"| EF2
  U -->|"checkout overlay"| P
```

### 0.2 Hosting details (Hetzner first, Vercel optional)
- **Production frontend:** one small Hetzner Cloud VM (e.g. CX22) running **Caddy**. Caddy handles automatic TLS, SPA fallback to `index.html`, security headers and CSP, gzip/zstd, and immutable caching for `/assets/*`.
  - If you want git-push deploys and a UI on top of Caddy, use **Coolify** on the same VM.
  - Deploys come from GitHub Actions: build, `rsync` `dist/` over SSH, then an atomic symlink swap.
- **Demo build:** served by the same VM as a separate Caddy site (`demo.teiln.app`).
- **Vercel (optional):** use only for PR preview deployments, which contain no production data. Moving production hosting to Vercel later means changing the deploy target, not the code.
- **Supabase:** Supabase Cloud in the EU. Staging uses the existing Ireland project; the production region remains to be decided. Sign the Supabase DPA.
  - *Long-term option:* self-host Supabase on Hetzner if full EU-provider sovereignty becomes a requirement. This carries significant ops cost (backups, upgrades, monitoring), so it is not recommended for v1.
- **Static assets:** with fonts self-hosted, the app makes no third-party requests except to Supabase, the payment provider overlay, and (server-side) Gemini.

### 0.3 Read-only demo build
- Selected by a build flag: `VITE_APP_MODE=demo | production`. All demo code (seed data, demo users, sample receipts) is loaded via dynamic `import()` behind this flag, so it is **tree-shaken out of the production bundle**.
- Demo behavior:
  - In-memory seed data only. No Supabase client and no network writes.
  - Mutations are either disabled with a "Sign up to save" CTA, or kept in session memory and reset on reload.
  - Receipt scanning uses the bundled sample presets only and never calls Gemini.
  - No login, no payments, and a persistent "Demo" banner linking to the production app.
- The demo is built in the same CI pipeline and deployed to `demo.teiln.app`. Add `noindex` or a canonical URL pointing to the main site.

### 0.4 Payments: Paddle vs Creem
Both are **Merchants of Record**: they collect EU VAT and issue invoices, so you don't register for VAT OSS or handle invoicing yourself.

| | Paddle | Creem |
|---|---|---|
| Maturity | Established; large SaaS customer base | Newer, indie/SaaS focused |
| Approval | Requires live site, pricing page, terms, refund policy, and domain review | Typically lighter onboarding (verify) |
| Fees | Verify the current pricing page | Verify the current pricing page |
| Checkout | Overlay or inline (Paddle.js), customer portal | Hosted checkout, customer portal (verify) |

**Recommendation:** start the **Paddle** application early, since approval can take days and requires the legal pages from Phase 4. Implement against a neutral interface, so Creem can be swapped in if Paddle rejects or delays approval:
- Table `subscriptions(user_id, provider, provider_customer_id, provider_subscription_id, plan, status, current_period_end)`
- Edge Function `billing-webhook` verifies the provider signature, then upserts `subscriptions`. The user's tier is **derived** from that row, never written by the client.

> [!NOTE]
> "Cremio" is assumed to mean **Creem** (creem.io). Please correct this if another provider was meant.

---

## 1. 🚨 Blockers found in review (must fix before real users)

### 1.1 Data is not shared, so the app is not actually collaborative
- [`DataContext.tsx`](../src/context/DataContext.tsx) stores **all** domain data in each browser's `localStorage`. That covers expenses, settlements, messages, reactions, milestones, recurring expenses, and settlement requests.
- Only `groups`, `group_members`, and `profiles` are written to Supabase, fire-and-forget, with errors swallowed.
- An expense added on one phone **never appears** for other group members.
- [`server.ts`](../server.ts) keeps groups and members in in-memory `Map`s, which are lost on restart.

### 1.2 ID formats don't match the database schema
- The client generates IDs like `grp_${Date.now()}`, `usr_…`, and `exp_…`. The schema uses `UUID` columns, so Supabase upserts **fail silently**. `Date.now()` IDs can also collide.

### 1.3 The server API has no authentication
- `GET /api/groups` returns **every group including its invite token**.
- `POST /api/groups` lets anyone overwrite any group.
- `POST /api/groups/:id/join` adds **any `userId`** to any group.
- `POST /api/scan-receipt` has no auth or rate limit, so anyone can run up your Gemini bill. The 20 MB JSON limit applies to all routes.
- The `.or(\`id.eq.${tokenOrId},…\`)` filters interpolate user input into PostgREST, which allows filter injection (server and `DataContext.tsx`).

### 1.4 Row-Level Security requires deployment and end-to-end verification
- Versioned migrations are the schema source of truth. Their local pgTAP tests pass, but hosted policies and real two-user behavior have not been verified.
- The prototype still lets the client change its locally displayed tier. The new schema omits a client-writable profile tier, but billing is not yet integrated.

### 1.5 Payments and subscriptions are fake
- [`UpgradeModal.tsx`](../src/components/UpgradeModal.tsx) and [`ReceiptScannerModal.tsx`](../src/components/ReceiptScannerModal.tsx) call `updateSubscriptionTier()` directly.
- The scan quota lives in `localStorage` ([`receiptScanQuota.ts`](../src/lib/receiptScanQuota.ts)), and a visible **"Reset Scan Count"** button resets it.

### 1.6 Receipt OCR returns made-up data
- When Gemini fails or isn't configured, `/api/scan-receipt` returns a **random fake receipt** with `success: true` and `confidenceScore: 0.95`.
- The model ID `gemini-3.8-flash` and the `User-Agent: aistudio-build` header are hardcoded AI Studio leftovers.

### 1.7 Local "secure mode" auth is not secure
See [`AuthContext.tsx`](../src/context/AuthContext.tsx) and [`authSecurity.ts`](../src/lib/authSecurity.ts):
- Hashes are stored in `localStorage` as a single round of SHA-256, with a 32-bit fallback hash.
- Login now rejects missing or invalid local credentials. Password recovery requires a Supabase recovery session; local password recovery is disabled.
- Demo accounts with `password123` are seeded and displayed. `switchUser()` lets you impersonate any cached user. `logout()` doesn't clear cached financial data.

### 1.8 Demo data and debug back doors ship to every user
- Production users get the seed data. The server preloads guessable invite tokens such as `tahoe_magic_2026`.
- Invite links "reconstruct" a group from URL params (`?join=x&name=…`), which enables spoofing.
- The application client now reads Supabase credentials from environment configuration rather than the old localStorage override; the setup and diagnostic UI still needs removal from production.
- Verbose auth logging, `window.verifySupabaseAuth`, and the JWT token inspector are exposed in production.

---

## 2. ⚠️ High priority (hardening and quality)

**Server → Supabase migration** (follows from decision 1)
- Delete `server.ts`, `express`, `dotenv`, `tsx`, and `@google/genai` from the frontend package. Gemini moves into an Edge Function.
- Remove `npm start` / `NODE_ENV=production tsx …`. The production artifact becomes just `dist/`.

**Edge (Caddy on Hetzner)**
- Headers: CSP (allow `self` plus the Supabase URL plus the Paddle/Creem domains), HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` (camera=self), `frame-ancestors 'none'`.
- Rate limiting for the Edge Functions themselves happens in-function (per user ID).

**Service worker** ([`sw.js`](../public/sw.js))
- It stale-while-revalidates **all GETs**, including Supabase responses, so **financial data persists in Cache Storage after logout**. Exclude everything except same-origin static assets.
- It is registered twice (`main.tsx` and `DataContext`). `skipWaiting` has no update prompt.
- "Push" is local `Notification` only. Real Web Push needs VAPID keys, a `push_subscriptions` table, and a sender Edge Function. Alternatively, drop the claim for v1.

**Real-time and jobs**
- Use Supabase Realtime channels per group for expenses, messages, and settlement requests.
- Move recurring expenses to **`pg_cron`**, so they are no longer client-triggered.

**Correctness**
- Store money as integer cents end to end.
- Per-group base currency only; the receipt's detected currency is ignored. Document this, or add FX later.
- Add unit tests for [`debtSimplification.ts`](../src/lib/debtSimplification.ts): rounding and zero-sum invariants.

**Code health**
- TS `strict`, ESLint and Prettier, Vitest, and Playwright E2E tests.
- Split oversized files: `GroupDetails.tsx` (73 KB), `LandingPage.tsx` (67 KB), `LanguageContext.tsx` (59 KB, move to JSON locales), `DataContext.tsx` (58 KB).
- Use TanStack Query (or similar) over Supabase, plus an offline write queue.
- Housekeeping: `package.json` name `react-example` and version `0.0.0`. Pick one lockfile (`bun.lock` vs `package-lock.json`). Move build tooling to `devDependencies`.

**Performance, PWA, and accessibility**
- Code-split with `React.lazy` (landing page, recharts, modals). Target under 250 KB gzip for the initial load.
- Add PNG icons (192/512), a maskable icon, and an `apple-touch-icon`.
- Remove `user-scalable=no, maximum-scale=1` (WCAG). Add `og:image` and a canonical URL.

---

## 3. ⚖️ Legal and compliance (Germany / EU)
- **Impressum** (DDG §5), **Datenschutzerklärung** (privacy policy), **AGB** (terms), and a **Widerrufsbelehrung** (withdrawal notice) for subscriptions. Paddle needs these pages to approve your account.
- **Self-host Google Fonts.** Loading them from Google's CDN was ruled a GDPR violation (LG München I, 2022).
- **DPAs (AVV):** Hetzner, Supabase, Google (Gemini), and Paddle/Creem. List them all as processors in the privacy policy.
- **Gemini:** receipt images are personal data sent to Google. Disclose this, ask for consent before the first scan, use the paid API tier (where data isn't used for training), and don't store images after parsing.
- **GDPR rights:** in-app account deletion and data export, plus retention rules for chat and receipts.
- **Consent:** none needed for strictly necessary storage. Any analytics must be opt-in; prefer self-hosted Plausible or Umami on Hetzner.

---

## 4. 🗺️ Phased roadmap

```mermaid
flowchart LR
  P0["Phase 0: Decisions ✅"] --> P1["Phase 1: Supabase backend and security"]
  P1 --> P2["Phase 2: Billing, AI, demo build"]
  P2 --> P3["Phase 3: Hardening, CI/CD, Hetzner"]
  P3 --> P4["Phase 4: Legal and launch"]
```

### Phase 0 — Decisions ✅ (done)
See section 0.

### Phase 1 — Supabase backend and security (about 2–3 weeks)
1. Use the existing Ireland project for **staging** and provision a separate **production** project in an EU region to be decided. Verify each project before applying migrations. Add `supabase/` to the repo (Supabase CLI) with **versioned migrations**.
2. Canonical schema with UUID PKs and FKs:
   - `profiles`, `groups`, `group_members`, `expenses`, `expense_splits`, `settlements`, `messages`, `reactions`, `milestones`, `recurring_expenses`, `settlement_requests`, `subscriptions`, `receipt_scans`
   - CHECK constraints, indexes on `group_id`, and money stored as integer cents.
3. **Strict RLS** on every table and operation via `is_group_member()` (`SECURITY DEFINER`, `SET search_path = ''`).
   - `tier` is derived from `subscriptions` and is not writable by clients.
   - Add a pgTAP RLS test suite that checks an anonymous user can't read or write other groups.
4. **Invites:** random 128-bit tokens; RPC `join_group(token)` validates server-side; tokens can be rotated and expired. Remove URL-based group reconstruction.
5. Rewrite the data layer so Supabase is the source of truth, with Realtime subscriptions and a local cache plus write queue for offline use.
6. **Auth:** Supabase only. Correct `PASSWORD_RECOVERY` flow, anonymous sign-in with CAPTCHA, guest-to-permanent account linking via `updateUser`/`linkIdentity`, and logout clears local caches.
7. **Remove** `server.ts`, local auth mode, `switchUser`, the seed data in production, the custom Supabase URL override, debug globals, and the token inspector. Gate dev tooling behind `import.meta.env.DEV`.

### Phase 2 — Billing, AI, demo build (about 1–2 weeks)
1. Edge Function **`scan-receipt`**:
   - Requires a JWT; checks quota against `receipt_scans`; per-user rate limit.
   - Size cap of about 5 MB; MIME allow-list.
   - Gemini model ID from a secret/env var; timeout plus retry.
   - **No fake fallback**: returns an explicit error and the UI offers manual entry.
2. **Billing:** Paddle (or Creem) checkout overlay plus the signature-verified **`billing-webhook`** Edge Function writing `subscriptions`. Paddle sandbox end-to-end tests.
3. Remove the client-side quota and the "Reset Scan Count" button.
4. **Read-only demo build** (`VITE_APP_MODE=demo`) as described in 0.3.
5. `pg_cron` job for recurring expenses.

### Phase 3 — Hardening, CI/CD, Hetzner (about 1–2 weeks)
1. **Hetzner:** provision a CX22 (Falkenstein/Nuremberg).
   - Firewall (22 from your IP only, plus 80 and 443), SSH keys only, unattended upgrades, fail2ban.
   - Caddy with security headers and SPA fallback, for both `teiln.app` and `demo.teiln.app`.
   - Optional: Coolify. Optional: Hetzner Storage Box or snapshot backups for the VM.
2. **GitHub Actions:** lint → typecheck → test (Vitest + pgTAP) → build (prod + demo) → deploy to Hetzner via SSH/rsync → `supabase db push` to staging and then production (manual approval for production).
3. Fix service worker caching, code-splitting, PWA icons, and an a11y pass (Lighthouse ≥ 90 across the board).
4. **Supabase:** custom SMTP with an EU provider (e.g. Brevo or Mailjet), auth email templates in DE and EN, redirect URLs, leaked-password protection, PITR backups.
5. **Observability:** Sentry (EU region) or self-hosted GlitchTip on Hetzner; uptime checks; Supabase log drains.

### Phase 4 — Legal and launch (about 1 week)
1. Legal pages live (Impressum, privacy policy, terms, withdrawal notice). Fonts self-hosted. DPAs signed with Hetzner, Supabase, Google, and Paddle/Creem.
2. Submit and pass the **Paddle domain/account review**, or switch to Creem.
3. RLS penetration smoke test, load test of the Edge Functions.
4. Soft beta with a few real groups, then go live.

---

## 5. ✅ Go-live checklist
- [ ] Two users on different devices see the same expenses in real time
- [ ] pgTAP RLS tests pass: no cross-group read or write, including for anonymous guests
- [ ] `tier` changes only via the signed billing webhook
- [ ] `server.ts` removed; every Edge Function validates the JWT
- [ ] The production bundle contains no seed data, `password123`, debug globals, or Supabase override (CI grep check)
- [ ] Receipt scan fails honestly; quota is enforced server-side
- [ ] The service worker caches only static assets; logout clears local data
- [ ] Demo build is live at `demo.teiln.app`, is read-only, and makes zero network writes
- [ ] CI/CD green; Lighthouse PWA, a11y, and performance scores are at least 90
- [ ] Caddy security headers verified (securityheaders.com grade A)
- [ ] Legal pages live, fonts self-hosted, all DPAs signed
- [ ] Backups (Supabase PITR), error monitoring, and uptime alerts configured; staging exists

**Rough total effort:** about **6–9 weeks** for one developer. Phase 1 is the critical path.
