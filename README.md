# Fiber Freight Pay — Prototype v1 (Testnet & Simulated)

A local full-stack Next.js (App Router) + TypeScript web application prototype built for **Ebube Chukwuma** to review with **Gerard** (Transport & Logistics Director, Romanian market) following the Nervos Talk discussion:
<https://talk.nervos.org/t/idea-for-feedback-a-post-quantum-private-dollar-and-ckb-account/11542>.

> **Status:** Local private prototype only. Do **not** treat this as a production payment system or post-quantum private payment system. Never use CKB mainnet — mainnet nodes and `fibb...` invoices are hard-rejected.

---

## Pilot Scenario: Bucharest → Belgrade

A fictional Romanian freight forwarder (**Danube Freight Forwarding SRL**) pays a fictional Serbian subcontracted road carrier (**Balkan Road Express DOO**, non-EU) for a shipment from **Bucharest, RO → Belgrade, RS**, invoiced in **EUR** (e.g. `1,850.00 EUR`).

This models the workflow pain points Gerard described:
- Long 60–90 day cross-border payment terms and non-EU carrier payouts (Serbia, Turkey).
- Manual matching between transport orders, carrier invoices, and CMR/POD delivery proofs.
- Keeping commercial rates, amounts, and business relationships off public chains while giving authorized accountants, auditors, and tax authorities a downloadable reconciliation record.

---

## What It Does

1. **Register Transport Order** — forwarder, carrier, jurisdiction, route, reference, agreed amount, currency, and a transparent demo conversion to Testnet CKB (`EUR_TO_TEST_CKB_RATE`, default `0.01`, so `€1,850.00 → 18.50 Test CKB`).
2. **Record Proof of Delivery (CMR / POD)** — CMR number, delivery timestamp, receiver signature, optional off-chain document hash, and notes.
3. **Register & Match Carrier Invoice** — 4-point validation against the transport order:
   - Carrier name
   - Order reference
   - Exact amount (integer cents)
   - Currency
4. **Approval & Automatic Single Payout** — as soon as **all** gates are satisfied (CMR/POD recorded + invoice matched + invoice approved + no dispute + sufficient funds), the backend automatically triggers **exactly one** payment. This works regardless of whether CMR/POD or invoice approval arrives last.
5. **Blocking & Safety Rules**
   - Blocks on mismatched invoices (cannot approve or pay).
   - Blocks on missing CMR/POD or unapproved invoices.
   - Blocks on active disputes (with dispute hold + resolve controls).
   - Blocks on insufficient balance / Fiber channel liquidity (without deducting balance).
   - Prevents duplicate payments across **sequential retries, concurrent requests, and process restarts** via SQLite `BEGIN IMMEDIATE` transactions + a partial unique index (`idx_one_active_payment_per_shipment`) + startup crash recovery.
   - Handles **uncertain payment timeouts** safely: marks payment `UNCERTAIN`, blocks blind retries, and provides explicit reconciliation (`get_payment`) before any retry is permitted.
6. **Accountant CSV Export** — downloads a UTF-8 BOM, RFC-4180, formula-injection-safe CSV linking shipment, invoice, CMR/POD, approval, dispute status, payment mode, settlement asset label, Test CKB amount, Fiber fee, `payment_hash`, `payment_preimage`, timestamps, and reconciliation notes.

---

## Honest Limitations & Privacy Boundaries

- **No live USDC or USDT on CKB:** As of December 2026, Force Bridge has sunset and USDI was discontinued in June 2026. This prototype uses **Testnet CKB** (either simulated locally or real Fiber Network `Fibt` on CKB `pudge` testnet). It is **not real euros**.
- **Privacy boundary:** All commercial details (company names, routes, invoice numbers, CMR numbers, EUR amounts) stay strictly off-chain in local SQLite (`data/freight-pay.sqlite`). Fiber invoice `description` is forced to `""` and no `custom_records` are sent. Fiber payments route **off-chain**, but **opening and closing Fiber payment channels is visible on-chain**.
- **Not post-quantum private:** Do not describe or rely on this prototype as a post-quantum private payment system.
- **No silent fallback:** In `FIBER_TESTNET` mode, if the Fiber node is unreachable, returns a mainnet `chain_hash`, or lacks liquidity, the payment fails loudly and **never** falls back to `SIMULATED` mode.
- **Deferred integrations:** Real EUR/USD settlement (requires a live stablecoin and licensed providers), VAT/e-invoicing compliance, and integrations with Romanian accounting tools (**SAGA, SmartBill Conta, WinMENTOR, NextUp, ContApp**) or TMS/ERP platforms are out of scope for v1.

---

## Quick Start (Simulated Mode — Zero External Setup)

Requirements: **Node.js 22+** (verified on Node `v26.7.0`, uses built-in `node:sqlite`).

```bash
npm install
npm run build
npm start
```

Open **http://127.0.0.1:3000**.

Try the workflow in **Simulated Mode**:
1. Click **Load Bucharest → Belgrade Example** → **Register Transport Order**.
2. Click **Fill Sample CMR** → **Record CMR / POD**.
3. Test blocking: click **Fill Mismatched (+€140)** → **Register & Validate Invoice** (approval is disabled).
4. Click **Fill Matching** → **Update & Re-Validate Invoice** → **Approve Invoice & Auto-Pay** → payment settles automatically in simulated mode.
5. Click **Test Duplicate Payment Guard** to verify duplicate payment prevention.
6. Toggle **Simulate network timeout on next payment** in the top banner on a new shipment to test `UNCERTAIN` → **Reconcile Payment Status (No Re-send)**.
7. Switch to **Accountant Ledger & Scope** and click **Download Full Accountant CSV**.

Development mode (Next.js App Router hot reload):
```bash
npm run dev
```

---

## Setting Up CKB Testnet Mode (Real Fiber Network Node RPC)

Verified against `nervosnetwork/fiber` **v0.10.1 / v0.11.0-rc3** JSON-RPC 2.0 API (`u64` / `u128` hex-encoded parameters, `Currency: "Fibt"`, `ChannelState.state_name: "ChannelReady"`).

### Environment Variables (`.env.example`)
```bash
PORT=3000
DB_PATH=./data/freight-pay.sqlite
PAYMENT_MODE=FIBER_TESTNET
EUR_TO_TEST_CKB_RATE=0.01
FIBER_FORWARDER_RPC_URL=http://127.0.0.1:8227
FIBER_CARRIER_RPC_URL=http://127.0.0.1:8237
```

### Mainnet Safety Guards
- Rejects CKB mainnet `chain_hash` (`0x92b197aa1fba0f63633922c61c92375c9c074a93e85963554f5499fe1450d0e5`).
- Only accepts CKB testnet (`pudge`) `chain_hash` (`0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606`).
- Only creates/accepts `Fibt` (testnet) invoices; hard-rejects `Fibb` (mainnet).

### Running Two Local `fnn` Nodes on CKB Testnet
1. Use `fnn` (`v0.10.1+` or `v0.11.0-rc3`) from <https://github.com/nervosnetwork/fiber/releases>.
2. Create two isolated directories (e.g. `.testnet-nodes/forwarder` and `.testnet-nodes/carrier` — already gitignored).
3. Put a fresh **testnet-only** 32-byte hex private key in each node's `ckb/key`, derive its `ckt1...` address, and fund both from the official testnet faucet (<https://faucet.nervos.org/>).
4. Configure each node with `chain: testnet`, `ckb.rpc_url: "https://testnet.ckbapp.dev/"`, testnet `FundingLock`/`CommitmentLock` scripts from Fiber's `config/testnet/config.yml`, `announce_private_addr: true`, and distinct ports (`8227/8228` and `8237/8238`).
5. Start both nodes with `FIBER_SECRET_KEY_PASSWORD="<ephemeral>" fnn -c config.yml -d .`.
6. Call `connect_peer` from forwarder to carrier's multiaddr, then `open_channel` (e.g. `funding_amount: "0x4a817c800"` for `200 Test CKB`).
7. Wait until `list_channels` reports `state.state_name === "ChannelReady"`.
8. Start the app with `PAYMENT_MODE=FIBER_TESTNET npm start` (or switch to **CKB Testnet (Fiber RPC)** in the UI banner).

---

## Automated Tests

```bash
npm run typecheck
npm test
```

Test coverage (`16` tests across `3` suites):
- `tests/freight-workflow.test.ts` (11 tests): happy paths (both POD-last and approval-last), blocking on missing POD / all 4 invoice mismatches / unapproved invoice / dispute / insufficient funds, sequential duplicate retry blocking, 10 concurrent payment requests, uncertain timeout reconciliation (`Success` and `Failed` with refund), restart recovery of `IN_FLIGHT` payments, and formula-safe accountant CSV export.
- `tests/fiber-rpc.test.ts` (4 tests): mock JSON-RPC 2.0 Fiber v0.10/v0.11 server verifying exact hex `u64`/`u128` serialization, **zero commercial metadata leaked** in any RPC request body, mainnet `chain_hash` / `Fibb` hard rejection, **no silent fallback** when testnet RPC is offline, and uncertain `send_payment` RPC timeout reconciliation via `get_payment`.
- `tests/api.test.ts` (1 test): full Next.js Route Handler HTTP workflow including `409 Conflict` duplicate guard (with empty POST body) and CSV download endpoint.

---

## Verification Notes (Live CKB Testnet vs Simulated)

### 1. Tested Live on CKB Testnet (`pudge`) — Real Fiber Network Nodes
Executed on **26 Dec 2026** using two fresh ephemeral `fnn v0.11.0-rc3` (`7fb6b0a 2026-12-17`) nodes funded from the official Nervos CKB testnet faucet (`https://faucet-api.nervos.org/claim_events`, claim IDs `711296` & `711297`, 10,000 Test CKB each):

- **Chain hash (verified on both nodes):** `0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606` (CKB testnet `pudge`)
- **Forwarder node pubkey:** `031e446fb1afb480a480fd41d366407bbb852fb9cf97ab1bc01cf3b848cdbf2a9a`
- **Carrier node pubkey:** `02151cbe29e378df06b44ebc0a95428fb9d5a4f36cef14cdae7b98604d2bbd1efc`
- **Channel ID:** `0x44d76aa6301d2898619f091c41de91a684c85fd74a99bbc61b73fea4223b9983`
- **On-chain funding tx (visible on CKB testnet explorer):** `0xc608e4ad398d5ea173ef4798dbd9ce49cc9eaa8ba90d6df6d7854087d281975a` (outpoint index `0`, committed in block `0x166cd14` / `23514388`)
- **Shipment:** `TO-2026-RO-RS-TESTNET-01` (Bucharest, RO → Belgrade, RS, `1,850.00 EUR` mapped to `18.5 Test CKB` at demo rate `0.01`)
- **Live off-chain Fiber settlement (`pay_2a13ca41`):**
  - `fiberPaymentHash`: `0x5d5b52703e7134aeb0b232307fb1045caaafe549f0853bc74453316ce9a66d92`
  - `fiberPaymentPreimage`: `0x3fad8eed3b8bcfce4865e5848f05310519294e9dd0236dc643463ca1fc4fc22d`
  - `fiberFeeShannons`: `0` (direct channel)
  - Balance shift: Forwarder `100` → `81.5 Test CKB`; Carrier `0` → `18.5 Test CKB`
- **Duplicate payment guard on live testnet:** `POST /api/shipments/shp_ed2d0a2e/pay` returned `409 Conflict` (`DUPLICATE_PAYMENT_PREVENTED`).
- **Privacy check on carrier node (`get_invoice`):** `attrs` contained only `description: ""`, `expiry_time`, `final_htlc_minimum_expiry_delta`, and `payee_public_key` — **zero** commercial details.
- **Note on ephemeral nodes:** The temporary `.testnet-nodes/` directory and keys are gitignored and stopped after verification; **no mainnet funds or personal wallets were touched**.

### 2. Tested Only in Simulated Mode / Automated Tests
- Blocking on mismatched invoices (carrier, reference, amount, currency), missing CMR/POD, unapproved invoice, and active disputes.
- Blocking on insufficient balance without deduction, followed by retry after top-up.
- 10 concurrent payment triggers racing simultaneously (strictly 1 succeeds, 9 return `DUPLICATE_PAYMENT_PREVENTED`).
- Crash/restart recovery of `IN_FLIGHT` payments to `UNCERTAIN`, and reconciliation of uncertain payment timeouts resolving to either `Success` or `Failed` (with refund).
- Hard rejection of CKB mainnet `chain_hash` and `Fibb` invoices, and explicit failure without silent fallback when a testnet Fiber RPC node is unreachable.
- Multi-hop routing fees, public gossip routing, UDT stablecoin channels, and external fiat/accounting integrations were **not** tested live on testnet.
