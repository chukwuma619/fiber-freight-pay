#!/usr/bin/env bash
set -euo pipefail

# Official Fiber v0.10.1 operations helper.
# Defaults to running fnn-cli inside the `fiber-node` Docker Compose service.
# Pass `--url http://127.0.0.1:8227` (or set FIBER_RPC_URL) to target a native node directly.

SERVICE="${FIBER_SERVICE:-fiber-node}"
RPC_URL="${FIBER_RPC_URL:-}"
NO_PROXY="127.0.0.1,localhost"
export NO_PROXY

if [ "${1:-}" = "--url" ]; then
  RPC_URL="$2"
  shift 2
fi

if [ "${1:-}" = "--service" ]; then
  SERVICE="$2"
  shift 2
fi

run_cli() {
  if [ -n "${RPC_URL}" ]; then
    fnn-cli --url "${RPC_URL}" "$@"
  else
    docker compose exec -T -e NO_PROXY=127.0.0.1,localhost "${SERVICE}" fnn-cli "$@"
  fi
}

rpc_call() {
  local payload="$1"
  local url="${RPC_URL:-http://127.0.0.1:8227}"
  curl -fsS --noproxy 127.0.0.1,localhost -X POST \
    -H "Content-Type: application/json" \
    -d "${payload}" \
    "${url}"
}

usage() {
  cat <<'EOF'
Usage: fiber-ops.sh [--service <name> | --url <rpc_url>] <command> [args...]

Commands:
  info                                   Show node_info (pubkey, chain_hash, default_funding_lock_script)
  peers                                  List connected peers
  channels                               List open channels
  channels-pending                       List pending channel-opening attempts
  connect <pubkey> <address> [save]      Connect to a Fiber peer (save defaults to true)
  open-channel <pubkey> <ckb> [public]   Open channel with integer CKB amount (public defaults to false)
  close-channel <channel_id> [--force]   Close channel cooperatively using default_funding_lock_script
EOF
}

cmd="${1:-help}"
shift || true

case "${cmd}" in
  info)
    run_cli info
    ;;
  peers)
    run_cli peer list_peers
    ;;
  channels)
    run_cli channel list_channels
    ;;
  channels-pending)
    run_cli channel list_channels --only-pending true
    ;;
  connect)
    if [ "$#" -lt 2 ]; then
      echo "ERROR: connect requires <pubkey> <address> [save=true]" >&2
      exit 1
    fi
    pubkey="$1"
    address="$2"
    save="${3:-true}"
    run_cli peer connect_peer --pubkey "${pubkey}" --address "${address}" --save "${save}"
    ;;
  open-channel)
    if [ "$#" -lt 2 ]; then
      echo "ERROR: open-channel requires <pubkey> <amount_ckb> [public=false]" >&2
      exit 1
    fi
    pubkey="$1"
    amount_ckb="$2"
    public="${3:-false}"
    if ! printf '%s' "${amount_ckb}" | grep -Eq '^[0-9]+$' || [ "${amount_ckb}" -le 0 ]; then
      echo "ERROR: <amount_ckb> must be a positive integer." >&2
      exit 1
    fi
    shannons=$((amount_ckb * 100000000))
    run_cli channel open_channel --pubkey "${pubkey}" --funding-amount "${shannons}" --public "${public}"
    ;;
  close-channel)
    if [ "$#" -lt 1 ]; then
      echo "ERROR: close-channel requires <channel_id> [--force]" >&2
      exit 1
    fi
    channel_id="$1"
    force="false"
    if [ "${2:-}" = "--force" ]; then
      force="true"
    fi
    if ! command -v python3 >/dev/null 2>&1; then
      echo "ERROR: python3 is required to extract default_funding_lock_script from node_info." >&2
      exit 1
    fi
    node_info_json="$(rpc_call '{"id":1,"jsonrpc":"2.0","method":"node_info","params":[]}')"
    close_payload="$(python3 - "${node_info_json}" "${channel_id}" "${force}" <<'PY'
import json, sys
info = json.loads(sys.argv[1])
channel_id = sys.argv[2]
force = sys.argv[3] == "true"
script = info.get("result", {}).get("default_funding_lock_script")
if not script:
    raise SystemExit("ERROR: node_info did not return default_funding_lock_script.")
print(json.dumps({
    "id": 2,
    "jsonrpc": "2.0",
    "method": "shutdown_channel",
    "params": [{
        "channel_id": channel_id,
        "close_script": script,
        "fee_rate": "0x3e8",
        "force": force,
    }],
}))
PY
)"
    rpc_call "${close_payload}"
    echo ""
    ;;
  help|-h|--help)
    usage
    ;;
  *)
    echo "Unknown command: ${cmd}" >&2
    usage >&2
    exit 1
    ;;
esac
