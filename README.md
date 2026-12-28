# Fiber Freight Pay — Monorepo (Carrier Fiber Node + Relay Worker + Next.js Web)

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
│   ├── worker/          # @fiber-freight/worker — Hono backend, Drizzle ORM (SQLite), carrier Fiber RPC, invoice poller
│   └── web/             # @fiber-freight/web — Next.js 16 App Router website (runtime /api/[...path] proxy + QR invoice view)
├── services/
│   └── fiber-node/      # JIT-enabled Fiber (v0.11.0-rc3-jit.6) testnet carrier (receiver) node + Studio LSP config
├── tests/               # Domain, Fiber RPC, worker poller, and Next.js proxy tests
└── docker-compose.yml   # One-command VPS deployment on private freight_net bridge
```

```text
Fiber Studio App (payer)
       │  scans QR / pastes fibt1... invoice & pays off-chain
       ▼
services/fiber-node (carrier-fiber, v0.11.0-rc3-jit.6 + Studio LSP JIT, P2P :8228 / RPC :8227)
       ▲  new_invoice / get_invoice / cancel_invoice (JSON-RPC 2.0, testnet ONLY)
       │
apps/worker (Hono + Drizzle ORM + FiberRelayWorker, :4000)
       ▲  /api/[...path] runtime proxy (WORKER_URL)
       │
apps/web (Next.js, :3000) ◄──HTTP── Browser (shows invoice & QR barcode)
```

- **Receiver-only node + JIT inbound liquidity (Studio LSP):** There is **no sender node** in this stack. `carrier-fiber` builds the JIT-enabled Fiber fork (`v0.11.0-rc3-jit.6`) and registers automatically with **Studio LSP** (`0323292c...`) so the carrier can receive payments from both **Fiber Studio** (mobile/desktop) and normal Fiber nodes without manually sourcing inbound channels. First-time JIT opens on testnet require `>= 100 CKB` (with a 10 CKB sender-paid open fee), so the default demo rate is `0.1` (`1,850.00 EUR` → `185 Test CKB`).
- **Strict separation:** `apps/web` has zero direct SQLite or Fiber node dependencies. The worker (`4000`) and carrier Fiber RPC (`8227`) stay bound to `127.0.0.1` on the VPS host and communicate over the private Docker `freight_net` network.
- **Automatic settlement detection:** `FiberRelayWorker` polls `get_invoice` periodically (every 5s by default) and the UI also polls every 3s while an invoice is awaiting payment, transitioning the order straight to `PAID` once settled.

---

## Quick Start — Local Development (Simulated Mode)

Requirements: **Node.js 22+**.

```bash
npm install
npm run dev
```

This builds `@fiber-freight/shared`, then starts both services concurrently:
- Worker backend + invoice poller: **http://127.0.0.1:4000** (`GET /api/health`, `GET /api/worker/status`)
- Next.js website: **http://127.0.0.1:3000** (proxies `/api/*` → `http://127.0.0.1:4000`)

Try the Bucharest → Belgrade workflow in **Simulated Mode**:
1. Click **Load sample order** → **Create order**.
2. Click **Fill sample** → **Save delivery proof**.
3. Test blocking: click **Test mismatch** → **Validate invoice** (approval disabled).
4. Click **Fill matching** → **Update & re-validate** → **Approve & generate invoice**.
5. View the generated **Fiber invoice & QR code** (scan/copy for Fiber Studio).
6. In Simulated Mode, click **Simulate Fiber Studio payment** (or cancel the unpaid invoice via **Cancel invoice**).
7. Click **Test duplicate guard** after settlement to verify duplicate invoice prevention (`409 Conflict`).
8. Switch to **Ledger** and click **Export CSV**.

---

## One-Command VPS Deployment (Docker Compose)

1. Copy `.env.example` to `.env` and set a strong `FIBER_SECRET_KEY_PASSWORD` (plus optional `FIBER_ANNOUNCED_ADDR=/ip4/YOUR_VPS_IP/tcp/8228`):
   ```bash
   cp .env.example .env
   ```
2. Build and start the stack (`carrier-fiber`, `worker`, `web`):
   ```bash
   docker compose up -d --build
   ```
3. Check status and logs:
   ```bash
   docker compose ps
   docker compose logs -f worker carrier-fiber
   ```
4. Ensure the payer's **Fiber Studio** wallet is connected and has inbound routing to the carrier node's `pubkey` (visible inside the app's network status drawer or via `./services/fiber-node/scripts/fiber-ops.sh info`).
5. Put the Next.js web port (`WEB_PORT`, default `3000`) behind a TLS reverse proxy (Caddy or Nginx). Keep ports `8227` (Fiber RPC) and `4000` (worker API) private — `docker-compose.yml` binds them to `127.0.0.1` only.
6. See [`services/fiber-node/README.md`](services/fiber-node/README.md) for official `fnn-cli` / `fiber-ops.sh` usage, funding from <https://faucet.nervos.org/>, channel ops, backups, and the optional native (non-Docker) `v0.10.1` installer.

---

## Pilot Scenario: Bucharest → Belgrade

A fictional Romanian freight forwarder (**Danube Freight Forwarding SRL**) pays a fictional Serbian subcontracted road carrier (**Balkan Road Express DOO**, non-EU) for a shipment from **Bucharest, RO → Belgrade, RS**, invoiced in **EUR** (e.g. `1,850.00 EUR` mapped to `185 Test CKB` at demo rate `0.1`).

### What It Enforces
- **4-point invoice matching** (carrier, order reference, exact cents amount, currency).
- **Automatic single invoice generation** when CMR/POD + matched invoice + approval + no dispute are all met (regardless of whether POD or approval arrives last).
- **Duplicate & crash safety:** SQLite `BEGIN IMMEDIATE`, partial unique index (`idx_one_active_payment_per_shipment` covering `RESERVED`, `AWAITING_PAYMENT`, `IN_FLIGHT`, `UNCERTAIN`, `SUCCEEDED`), startup recovery of interrupted invoice records, cancel-vs-pay race check before cancelling, and background `get_invoice` polling via `FiberRelayWorker`.
- **Accountant CSV export:** UTF-8 BOM, RFC-4180, formula-injection-safe CSV linking shipment, invoice, CMR/POD, approval, dispute, payment hash/preimage, fee, and reconciliation notes.

---

## Honest Limitations & Privacy Boundaries

- **No live USDC or USDT on CKB:** As of December 2026, Force Bridge has sunset and USDI was discontinued in June 2026. This prototype uses **Testnet CKB** (simulated locally or real Fiber `Fibt` on CKB `pudge` testnet). It is **not real euros**.
- **Privacy boundary:** Commercial details (names, routes, invoice numbers, CMR numbers, EUR amounts) stay strictly off-chain in local SQLite (`data/freight-pay.sqlite` / `worker_data` volume). Fiber invoice `description` is forced to `""`. Payments route **off-chain**, but **opening and closing Fiber payment channels is visible on-chain**.
- **Not post-quantum private:** Do not describe or rely on this prototype as a post-quantum private payment system.
- **No silent fallback:** In `FIBER_TESTNET` mode, unreachable RPC or mainnet `chain_hash`/`Fibb` invoice fails loudly and **never** falls back to `SIMULATED`.
- **Deferred integrations:** Real EUR/USD settlement, VAT/e-invoicing compliance, and Romanian accounting tool integrations (**SAGA, SmartBill Conta, WinMENTOR, NextUp, ContApp**) are out of scope for v1.

---

## Workspace Scripts & Tests

```bash
npm run typecheck    # builds shared, typechecks worker & web
npm test             # builds shared, runs Vitest across all 3 suites
npm run build        # builds shared, worker, and web standalone output

# Drizzle Kit schema commands (run inside apps/worker)
npm run db:generate -w @fiber-freight/worker
npm run db:push -w @fiber-freight/worker
```

Test suites:
- `tests/freight-workflow.test.ts`: happy paths, blocking rules, duplicate/concurrent invoice guards, cancellation & expiry, cancel-vs-pay safety, restart recovery, and CSV escaping.
- `tests/fiber-rpc.test.ts`: carrier Fiber v0.10/v0.11 JSON-RPC 2.0 hex serialization (`new_invoice`, `get_invoice`, `cancel_invoice`, `connect_peer`, `shutdown_channel`), zero commercial metadata leakage, mainnet rejection, no silent fallback, and transient RPC timeout handling.
- `tests/api.test.ts`: worker HTTP API end-to-end (`409` duplicate guard, `/cancel-invoice`, `/sim-pay`, CSV), `FiberRelayWorker.runTick()` auto-settlement detection, no audit-log spam on polling, and Next.js `/api/[...path]` runtime proxy forwarding.
