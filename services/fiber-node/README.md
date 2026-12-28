# Fiber Node Service (`nervos/fiber:0.10.1` — CKB Testnet Receiver Node)

Self-contained Docker wrapper around the **official `nervos/fiber:0.10.1` image** (alternative mirror: `ghcr.io/nervosnetwork/fiber:0.10.1`), configured strictly as the **carrier (receiver) node** on **CKB testnet (`pudge`)**. Payers scan the generated invoice QR code (or paste the `fibt1...` invoice) in **Fiber Studio** to pay it.

Aligned with the official Fiber docs:
- <https://www.fiber.world/docs/quick-start/run-a-node>
- <https://www.fiber.world/docs/quick-start/run-a-node/rust>
- <https://www.fiber.world/docs/quick-start/run-a-node/docker>
- <https://www.fiber.world/docs/quick-start/basic-transfer>

## Container Layout & Safety Rules
- **PID-1 signal handling:** runs via `/usr/bin/tini -- /usr/local/bin/fiber-entrypoint.sh`.
- **Persistent volume:** `FIBER_HOME=/fiber` (mounted via Docker volume `carrier_fiber_data`). Never delete `/fiber/fiber/store` and never run two `fnn` processes against the same data directory.
- **Key management (`ckb/key`):** must contain a raw **64-character hex** private key **without** `0x` prefix. If absent on first boot, `entrypoint.sh` either installs `FIBER_CKB_PRIVATE_KEY` (validated strictly as 64 hex chars) or generates a fresh testnet key via `openssl rand -hex 32` (`chmod 600`, never echoed). On first successful start, `fnn` **auto-encrypts `ckb/key` in-place** using `FIBER_SECRET_KEY_PASSWORD` — keep the same password on every restart and back up `/fiber` + the password separately.
- **Config rendering:** initializes `/fiber/config.yml` from the bundled official testnet template on first boot (preserved on subsequent restarts unless `FIBER_OVERWRITE_CONFIG=true`). Hard-rejects `chain: mainnet` on every boot.
- **RPC security:** `docker-compose.yml` binds JSON-RPC (`8227`) to **`127.0.0.1` only** on the VPS host. The worker reaches it internally via `http://carrier-fiber:8227`. Never expose unauthenticated RPC publicly.
- **Proxy tip:** `NO_PROXY=127.0.0.1,localhost` is set in the container to prevent `503 Service Unavailable` errors on local `fnn-cli` calls.

## Common Operations (`fiber-ops.sh`)

```bash
# Node info (includes pubkey, chain_hash, default_funding_lock_script)
./services/fiber-node/scripts/fiber-ops.sh info

# List peers & channels
./services/fiber-node/scripts/fiber-ops.sh peers
./services/fiber-node/scripts/fiber-ops.sh channels
./services/fiber-node/scripts/fiber-ops.sh channels-pending

# Connect to a peer (official v0.10.1 requires --pubkey and --address)
./services/fiber-node/scripts/fiber-ops.sh connect <peer_pubkey> /ip4/<peer_ip>/tcp/8228 true

# Open a channel (amount in integer Test CKB; e.g. 500 -> 50000000000 shannons)
./services/fiber-node/scripts/fiber-ops.sh open-channel <peer_pubkey> 500 false

# Cooperative close (fetches default_funding_lock_script from node_info, fee_rate 0x3e8)
./services/fiber-node/scripts/fiber-ops.sh close-channel <channel_id>
```

You can also run `fnn-cli` directly inside the container:
```bash
docker compose exec carrier-fiber fnn-cli info
docker compose exec carrier-fiber fnn-cli channel list_channels --only-pending true
```

To receive payments from **Fiber Studio**, make sure the payer's Fiber Studio node has a ready channel with inbound routing to this carrier node's `pubkey` (shown in the app's network panel). Fund your node's testnet `ckt1...` address at <https://faucet.nervos.org/> if you need to open outbound channels.

## Alternative: Local Native Installation (Without Docker)

Using the pinned official `v0.10.1` installer on Linux/macOS:
```bash
curl -sSfL https://raw.githubusercontent.com/nervosnetwork/fiber/v0.10.1/tools/install/install.sh \
  | INSTALL_REF=v0.10.1 FNN_VERSION=0.10.1 bash
~/.fiber/tools/install/install.sh ~/.fiber testnet
```

Notes for native setups:
- **macOS Gatekeeper:** if downloaded binaries are blocked, run `xattr -d com.apple.quarantine fnn fnn-cli`.
- **Proxy 503 errors:** run `export NO_PROXY=127.0.0.1,localhost`.
- **Manual `ckb-cli` key export:**
  ```bash
  mkdir -p ckb
  ckb-cli account export --lock-arg <lock_arg> --extended-privkey-path ./ckb/exported-key
  sed -n '1{s/^0x//;p;}' ./ckb/exported-key > ./ckb/key
  rm ./ckb/exported-key && chmod 600 ./ckb/key
  ```
- **Target the native node with `fiber-ops.sh`:** pass `--url http://127.0.0.1:8227`.

## Backups, Upgrades & Compatibility
- **Back up before upgrading:** stop `carrier-fiber` cleanly (`docker compose stop carrier-fiber`) and back up the full `/fiber` volume (`ckb/key`, `fiber/store`, `fiber/sk`, and `config.yml`). Store `FIBER_SECRET_KEY_PASSWORD` separately in a password manager.
- **V2 channels (v0.10.x):** 0.10.x releases use V2 P2P messaging; new channels require both peers to run `0.10.x`. Close and settle legacy V1 channels before upstream removes V1 support.
- **Storage migrations:** v0.10.1 includes built-in migrations from v0.8.x+; pre-v0.8.x databases require the matching v0.8.x `fnn-migrate` tool first.
