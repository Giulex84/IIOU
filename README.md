# IIOU — Personal IOUs for Pioneers

## App documentation · 14 November 2026

[Privacy Policy](privacy.html) · [Terms of Service](terms.html)

The privacy notice covers bilateral IOU records and Test-Pi payment audits. The optional support payment is separate from recorded agreements.


## Prepared persistence correction — 27 October 2026

Testnet correction based on upstream
`3fa699f21ab8906b9510cf4c1330be91199cc2f5`. Publication authorized on
27 October 2026; isolated real Redis validation passed on Vercel.
Authenticated Pi Browser acceptance remains pending.
IOU records and their user/pending indexes are saved in one Lua operation with
an exact snapshot comparison. A stale writer receives HTTP 409. Malformed
records or wrong-type indexes fail closed instead of resetting existing data.
Recurring settlement commits the source, its next cycle and indexes together;
retry after a lost response returns the persisted cycle identifier. Pending
username claims use the same snapshot guard. Group creation uses the explicit
single-record save callback; the whole group remains a set of separate commits.

Run `npm test` with Node.js 22/24, Python 3 and a local Lua 5.3/5.4 shared library.
The tests block network access and execute the production Lua scripts against
a small in-memory command model. This is not a real Redis or Upstash integration
test. Payment code, SDK mode, Testnet namespaces, agreement rules and credentials
are unchanged. See `TESTNET-CANDIDATE-2026-10-27.md` for gates and rollback limits.

IIOU is a Pi Testnet application for creating, confirming, tracking, and settling personal IOU records between Pioneers.

## Product model

IIOU is intentionally **non-custodial** in its core ledger flow. It does not lend Pi, hold user funds, route repayment funds between users, or arbitrate disputes. Participants create a shared record, the other participant accepts or declines it, the debtor can mark it paid, and the creditor confirms settlement.

Current lifecycle:

`proposed → accepted → payment_claimed → settled`

Alternative terminal states are `declined`, `cancelled`, and `closed_by_agreement`. An accepted agreement can be closed without settlement only after both participants confirm.

IIOU also supports a two-step **partial settlement record** while an IOU is accepted: the debtor can claim a partial payment, but it only counts toward the confirmed paid total after the creditor confirms it. Rejected partial claims remain in the activity history.

IIOU 2.5 Testnet also supports one-time, weekly and monthly agreements, suggested installment plans and private reminders requiring both participants’ revocable consent and limited to once every 72 hours. A recurring cycle is generated only after the current agreement is mutually settled. These application records do not custody or transfer Test-Pi between participants.

## Shared requests and group splits

Every agreement has a private share link for its two participants. The link never bypasses Pi authentication or server-side authorization.

`Split expense` creates 2–12 separate shares connected by common group metadata. Each share retains its own acceptance, due date and settlement lifecycle, while each participant can read only their own bilateral agreement. Creating a split never initiates a Test-Pi payment. See `GROUP_SPLITS.md`.

## Languages

The dashboard and Activity Center offer English and Simplified Chinese. The selection persists locally and affects interface copy only; user content and stored agreement data are never translated. See `LOCALIZATION.md`.

## Login bootstrap

After Pi authentication, `/api/auth` verifies the access token once, synchronizes pending agreements, records the login metric and returns both the verified user and the non-simulator agreement list. The dashboard and Activity Center render this payload directly; Testnet A2U diagnostics load independently after the main interface becomes available.

## Product surfaces

- `/` — main responsive IOU dashboard
- `/details.html` — authenticated activity center with full IOU timeline, due-state context, shared activity notes, partial settlement claims/confirmations, remaining balance, settlement receipt, and archive controls for closed IOUs
- `/test.html` — owner-only Pi Testnet two-party simulator used to exercise the lifecycle without bypassing Pi authentication

Simulator-created records are marked with `testMode: true`. They remain available to the owner-only simulator and storage diagnostics, but are excluded server-side from the normal `/api/ious` list used by the public dashboard and Activity Center. This keeps test data separate from the real product experience without deleting useful Testnet evidence.

## Pi integration

- Pi SDK v2, Testnet sandbox mode
- Pi Authentication only
- Access tokens are verified server-side with `GET /v2/me`
- Optional 1 Test-Pi support payment (`priceVersion: 2`) uses the standard U2A approve/complete handshake. The former 0.1 Test-Pi price is accepted only for previously approved, submitted, or completed payments.
- Payment ownership, direction, network, amount, memo, metadata, txid and final verification flags are checked server-side
- U2A completion is treated as successful only after Pi reports both `developer_completed` and `transaction_verified`
- Payment callbacks are idempotent: completed payments are recorded once and repeated callbacks return the same verified result
- A persistent payment audit record stores payment id, txid, Pi UID, username, amount, network, destination address, verification state and timestamps
- A txid cannot be reused for a different payment record
- Incomplete Pi payments are recovered after authentication when possible
- A2U remains deliberately disabled until a product-justified use case is approved for Testnet

## Storage

IIOU uses a Redis-compatible REST store (Upstash / Vercel Marketplace integration). The backend supports the environment variable names currently generated by the connected Vercel/Upstash integration as well as the common Upstash/Vercel KV names.

Supported examples include:

- `UPSTASH_REDIS_REST_URL`
- `UPSTASH_REDIS_REST_TOKEN`
- `KV_REST_API_URL`
- `KV_REST_API_TOKEN`
- prefixed Vercel Marketplace equivalents used by this Testnet project

All product keys are namespaced with `iiou:` so the shared Redis database can coexist with other applications without key collisions. Payment audit records use `iiou:payment:*`, `iiou:tx:*`, and per-user payment indexes.

## Required environment variables

- `PI_API_KEY` — Pi Developer Portal server API key for this Testnet app
- Redis REST URL/token variables shown above

`PI_APP_WALLET_SEED` is **not required by the current non-custodial ledger or U2A flow**. If retained for future A2U work, it must remain server-side only and must never be committed or exposed to the browser.

## Architecture

- `index.html` — responsive Pi Browser dashboard
- `details.html` — detailed activity/timeline experience
- `test.html` — owner-only Testnet lifecycle simulator
- `api/auth.js` — verified Pi sign-in
- `api/ious.js` — create/list real product IOUs; simulator records are excluded from normal listing
- `api/splits.js` — validate and create private shares for a group expense
- `api/iou-action.js` — controlled IOU state transitions
- `api/iou-detail.js` — timeline, shared notes, partial settlement confirmation and archive controls
- `api/pi-payment.js` — hardened, audited and idempotent Testnet U2A support payment
- `api/a2u.js` — explicitly disabled until a justified Testnet use case is implemented
- `lib/pi.js` — Pi Platform API helpers
- `lib/store.js` — persistent Redis REST storage plus IOU/payment audit helpers
- `admin.html` and `api/metrics.js` — owner-only aggregate telemetry (daily pseudonymous users, logins, lifecycle actions and completed support payments)
- `privacy.html`, `terms.html` — app policies
- `MAINNET_READINESS.md` — separation plan and launch gates for a future paired Mainnet app
- `PI_REVIEW_CHECKLIST.md` — reviewer-oriented Testnet verification path

## Security notes

The browser-supplied Pi user object is presentation-only. The backend uses the access token and Pi `/me` response as the identity source of truth. Mutating routes verify authentication and authorization before changing records. Partial payment claims require confirmation by the opposite role before they affect the confirmed paid balance. Payment delivery/audit state is derived from Pi Platform API responses rather than frontend claims. No email/password login, third-party login, fiat payment, or non-Pi token flow is present.

## Network

This repository is for the **IIOU Testnet app**. A separate Pi Mainnet application, credentials, wallet and deployment must be created and paired only after Testnet product, wallet, storage, security and payment testing are complete.


## Minimal analytics release

New Testnet analytics collection is disabled at the telemetry boundary. Existing historical data is preserved under the existing retention policy. Gameplay persistence, security controls and payment test receipts are unchanged.

## Pi Next midpoint candidate (Testnet only)

See [group split verification and demonstration](GROUP_SPLITS.md). This candidate changes no Pi payment flow, wallet, or Mainnet environment.
