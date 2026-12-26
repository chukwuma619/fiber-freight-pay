# Fiber Freight Pay — Monorepo (Fiber Node + Relay Worker + Next.js Web)

A VPS-deployable npm workspaces monorepo prototype built for **Ebube Chukwuma** to review with **Gerard** (Transport & Logistics Director, Romanian market) following the Nervos Talk discussion:
<https://talk.nervos.org/t/idea-for-feedback-a-post-quantum-private-dollar-and-ckb-account/11542>.

> **Status:** Private prototype only. Do **not** treat this as a production payment system or post-quantum private payment system. Never use CKB mainnet — mainnet nodes and `fibb...` invoices are hard-rejected.

---

## Monorepo Architecture

```text
fiber-freight-pay/
├── packages/
│   └── shared/          # @fiber-freight/shared — DTOs, constants, shannon math
├── apps/
│   ├── worker/          # @fiber-freight/worker — Hono backend, Drizzle ORM (SQLite), Fiber RPC, relay loop
│   └── web/             # @fiber-freight/web — Next.js 16 App Router website (runtime /api/[...path] proxy to WORKER_URL)
├── services/
│   └── fiber-node/      # Official nervos/fiber:0.10.1 testnet node wrapper + ops scripts
├── tests/               # Domain, Fiber RPC, worker relay loop, and Next.js proxy tests
└── docker-compose.yml   # One-command VPS deployment on private freight_net bridge
```

```text
Browser ──HTTP──► apps/web (Next.js, :3000)
                      │
                      │  /api/[...path] runtime proxy (WORKER_URL)
                      ▼
                  apps/worker (Hono + Drizzle ORM + FiberRelayWorker, :4000)
                      │
                      │  JSON-RPC 2.0 (CKB testnet / pudge ONLY)
                      ▼
                  services/fiber-node (nervos/fiber:0.10.1, P2P :8228 / RPC :8227)
```

- **Strict separation:** `apps/web` has zero direct SQLite or Fiber node dependencies. The worker (`4000`) and Fiber RPC (`8227`) stay bound to `127.0.0.1` on the VPS host and communicate over the private Docker `freight_net` network.
- **Active worker relay loop:** `FiberRelayWorker` polls Fiber node health periodically and automatically reconciles any `PAYMENT_UNCERTAIN` payments without blind re-sends.

---

## Quick Start — Local Development (Simulated Mode)

Requirements: **Node.js 22+**.

```bash
npm install
npm run dev
```

This builds `@fiber-freight/shared`, then starts both services concurrently:
- Worker backend + relay loop: **http://127.0.0.1:4000** (`GET /api/health`, `GET /api/worker/status`)
- Next.js website: **http://127.0.0.1:3000** (proxies `/api/*` → `http://127.0.0.1:4000`)

Try the Bucharest → Belgrade workflow in **Simulated Mode**:
1. Click **Load Bucharest → Belgrade Example** → **Register Transport Order**.
2. Click **Fill Sample CMR** → **Record CMR / POD**.
3. Test blocking: click **Fill Mismatched (+€140)** → **Register & Validate Invoice** (approval disabled).
4. Click **Fill Matching** → **Update & Re-Validate Invoice** → **Approve Invoice & Auto-Pay**.
5. Click **Test Duplicate Payment Guard** to verify duplicate payment prevention (`409 Conflict`).
6. Toggle **Simulate network timeout on next payment** on a new shipment — watch `PAYMENT_UNCERTAIN` get auto-reconciled by the background worker loop (or click **Reconcile Payment Status**).
7. Switch to **Accountant Ledger & Scope** and click **Download Full Accountant CSV**.

---

## One-Command VPS Deployment (Docker Compose)

1. Copy `.env.example` to `.env` and set a strong `FIBER_SECRET_KEY_PASSWORD` (plus optional `FIBER_ANNOUNCED_ADDR=/ip4/YOUR_VPS_IP/tcp/8228` and `PAYMENT_MODE=FIBER_TESTNET` once your testnet channel is open):
   ```bash
   cp .env.example .env
   ```
2. Build and start the stack (`fiber-node`, `worker`, `web`):
   ```bash
   docker compose up -d --build
   ```
3. (Optional) Start a second local demo carrier Fiber node alongside the forwarder:
   ```bash
   docker compose --profile carrier-demo up -d --build
   ```
4. Check status and logs:
   ```bash
   docker compose ps
   docker compose logs -f worker fiber-node
   ```
5. Put the Next.js web port (`WEB_PORT`, default `3000`) behind a TLS reverse proxy (Caddy or Nginx). Keep ports `8227` (Fiber RPC) and `4000` (worker API) private — `docker-compose.yml` binds them to `127.0.0.1` only.
6. See [`services/fiber-node/README.md`](services/fiber-node/README.md) for official `fnn-cli` / `fiber-ops.sh` usage, funding your testnet node from <https://faucet.nervos.org/>, connecting a peer (`--pubkey` + `--address`), opening a `ChannelReady` channel, cooperative channel closing, backups, and the optional native (non-Docker) `v0.10.1` installer.

---

## Pilot Scenario: Bucharest → Belgrade

A fictional Romanian freight forwarder (**Danube Freight Forwarding SRL**) pays a fictional Serbian subcontracted road carrier (**Balkan Road Express DOO**, non-EU) for a shipment from **Bucharest, RO → Belgrade, RS**, invoiced in **EUR** (e.g. `1,850.00 EUR` mapped to `18.50 Test CKB` at demo rate `0.01`).

### What It Enforces
- **4-point invoice matching** (carrier, order reference, exact cents amount, currency).
- **Automatic single payout** when CMR/POD + matched invoice + approval + no dispute + sufficient liquidity are all met (regardless of whether POD or approval arrives last).
- **Duplicate & crash safety:** SQLite `BEGIN IMMEDIATE`, partial unique index (`idx_one_active_payment_per_shipment`), startup recovery of `IN_FLIGHT` payments to `UNCERTAIN`, and background reconciliation via `FiberRelayWorker`.
- **Accountant CSV export:** UTF-8 BOM, RFC-4180, formula-injection-safe CSV linking shipment, invoice, CMR/POD, approval, dispute, payment hash/preimage, fee, and reconciliation notes.

---

## Honest Limitations & Privacy Boundaries

- **No live USDC or USDT on CKB:** As of December 2026, Force Bridge has sunset and USDI was discontinued in June 2026. This prototype uses **Testnet CKB** (simulated locally or real Fiber `Fibt` on CKB `pudge` testnet). It is **not real euros**.
- **Privacy boundary:** Commercial details (names, routes, invoice numbers, CMR numbers, EUR amounts) stay strictly off-chain in local SQLite (`data/freight-pay.sqlite` / `worker_data` volume). Fiber invoice `description` is forced to `""` and no `custom_records` are sent. Payments route **off-chain**, but **opening and closing Fiber payment channels is visible on-chain**.
- **Not post-quantum private:** Do not describe or rely on this prototype as a post-quantum private payment system.
- **No silent fallback:** In `FIBER_TESTNET` mode, unreachable RPC, mainnet `chain_hash`/`Fibb` invoice, or insufficient liquidity fails loudly and **never** falls back to `SIMULATED`.
- **Deferred integrations:** Real EUR/USD settlement, VAT/e-invoicing compliance, and Romanian accounting tool integrations (**SAGA, SmartBill Conta, WinMENTOR, NextUp, ContApp**) are out of scope for v1.

---

## Workspace Scripts & Tests

```bash
npm run typecheck    # builds shared, typechecks worker & web
npm test             # builds shared, runs Vitest (20 tests across 3 suites)
npm run build        # builds shared, worker, and web standalone output

# Drizzle Kit schema commands (run inside apps/worker)
npm run db:generate -w @fiber-freight/worker
npm run db:push -w @fiber-freight/worker
```

Test suites:
- `tests/freight-workflow.test.ts` (11 tests): happy paths, blocking rules, duplicate/concurrent guards, timeout reconciliation, restart recovery, and CSV escaping.
- `tests/fiber-rpc.test.ts` (6 tests): Fiber v0.10/v0.11 JSON-RPC 2.0 hex serialization (`new_invoice`, `send_payment`, `connect_peer`, `shutdown_channel`), zero commercial metadata leakage, mainnet rejection, no silent fallback, and RPC timeout reconciliation.
- `tests/api.test.ts` (3 tests): worker HTTP API end-to-end (`409` duplicate guard + CSV), `FiberRelayWorker.runTick()` auto-reconciliation, and Next.js `/api/[...path]` runtime proxy forwarding.
