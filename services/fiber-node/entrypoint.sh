#!/usr/bin/env bash
set -euo pipefail

DRY_RUN_RENDER="${FIBER_DRY_RUN_RENDER:-0}"
if [ "${1:-}" = "--render-only" ]; then
  DRY_RUN_RENDER=1
  shift
fi

if [ "$#" -eq 0 ]; then
  set -- fnn
fi

if [ "${1#-}" != "$1" ]; then
  set -- fnn "$@"
fi

# Pass through non-fnn commands immediately (e.g. `docker compose exec fiber-node fnn-cli info`)
if [ "$1" != "fnn" ] && [ "${DRY_RUN_RENDER}" != "1" ]; then
  exec "$@"
fi

# Also pass through --help / --version without requiring password or touching data dir
for arg in "$@"; do
  case "${arg}" in
    -h|--help|-V|--version)
      if [ "${DRY_RUN_RENDER}" != "1" ]; then
        exec "$@"
      fi
      ;;
  esac
done

if [ -z "${FIBER_SECRET_KEY_PASSWORD:-}" ]; then
  echo "[fiber-node] ERROR: FIBER_SECRET_KEY_PASSWORD is required and cannot be empty." >&2
  exit 1
fi

FIBER_HOME="${FIBER_HOME:-/fiber}"
KEY_DIR="${FIBER_HOME}/ckb"
KEY_FILE="${KEY_DIR}/key"
CONFIG_FILE="${FIBER_CONFIG:-${FIBER_HOME}/config.yml}"
TEMPLATE_FILE="${FIBER_CONFIG_TEMPLATE:-/usr/local/share/fiber/config/testnet/config.yml}"
if [ ! -f "${TEMPLATE_FILE}" ]; then
  TEMPLATE_FILE="/etc/fiber/config.testnet.yml"
fi

FIBER_NODE_NAME="${FIBER_NODE_NAME:-}"
FIBER_RPC_BIND="${FIBER_RPC_BIND:-0.0.0.0:8227}"
if [ "${DRY_RUN_RENDER}" != "1" ] && [ -z "${RPC_BISCUIT_PUBLIC_KEY:-}" ] && [[ "${FIBER_RPC_BIND}" == 0.0.0.0:* ]]; then
  RPC_PORT="${FIBER_RPC_BIND#0.0.0.0:}"
  CONTAINER_IP="$(hostname -i 2>/dev/null | awk '{print $1}')"
  if [ -n "${CONTAINER_IP}" ]; then
    EFFECTIVE_RPC_BIND="${CONTAINER_IP}:${RPC_PORT}"
  else
    EFFECTIVE_RPC_BIND="127.0.0.1:${RPC_PORT}"
  fi
else
  EFFECTIVE_RPC_BIND="${FIBER_RPC_BIND}"
fi
FIBER_P2P_PORT="${FIBER_P2P_PORT:-8228}"
FIBER_CKB_RPC_URL="${FIBER_CKB_RPC_URL:-https://testnet.ckbapp.dev/}"
FIBER_ANNOUNCED_ADDR="${FIBER_ANNOUNCED_ADDR:-}"

mkdir -p "${KEY_DIR}"

# Key bootstrap: never overwrite an existing key file (fnn auto-encrypts ckb/key in-place on first run).
if [ ! -f "${KEY_FILE}" ]; then
  if [ -n "${FIBER_CKB_PRIVATE_KEY:-}" ]; then
    CLEAN_KEY="${FIBER_CKB_PRIVATE_KEY#0x}"
    CLEAN_KEY="${CLEAN_KEY#0X}"
    if ! printf '%s' "${CLEAN_KEY}" | grep -Eq '^[0-9a-fA-F]{64}$'; then
      echo "[fiber-node] ERROR: FIBER_CKB_PRIVATE_KEY must be a raw 64-character hex private key (optional 0x prefix)." >&2
      exit 1
    fi
    printf '%s\n' "${CLEAN_KEY}" > "${KEY_FILE}"
    chmod 600 "${KEY_FILE}"
    echo "[fiber-node] Installed provided CKB testnet private key at ${KEY_FILE} (value not logged)."
  else
    openssl rand -hex 32 > "${KEY_FILE}"
    chmod 600 "${KEY_FILE}"
    echo "[fiber-node] Generated fresh ephemeral CKB testnet key at ${KEY_FILE} (value not logged)."
  fi
fi

# Config rendering: preserve existing config.yml unless FIBER_OVERWRITE_CONFIG=true
if [ ! -f "${CONFIG_FILE}" ] || [ "${FIBER_OVERWRITE_CONFIG:-false}" = "true" ]; then
  if [ ! -f "${TEMPLATE_FILE}" ]; then
    echo "[fiber-node] ERROR: Config template not found at ${TEMPLATE_FILE}." >&2
    exit 1
  fi

  mkdir -p "$(dirname "${CONFIG_FILE}")"

  awk \
    -v p2p_port="${FIBER_P2P_PORT}" \
    -v node_name="${FIBER_NODE_NAME}" \
    -v announced_addr="${FIBER_ANNOUNCED_ADDR}" \
    -v rpc_bind="${EFFECTIVE_RPC_BIND}" \
    -v ckb_rpc="${FIBER_CKB_RPC_URL}" \
    '
    BEGIN {
      section = ""
      wrote_node_name = 0
      wrote_announced_addr = 0
      in_announced_addrs = 0
    }
    /^[a-zA-Z0-9_]+:/ {
      # Leaving a section: emit any pending node_name/announced_addr cleanly
      if (section == "fiber" && in_announced_addrs && announced_addr != "" && !wrote_announced_addr) {
        print "    - \"" announced_addr "\""
        wrote_announced_addr = 1
      }
      in_announced_addrs = 0
      sec = $1
      sub(/:$/, "", sec)
      section = sec
      print
      next
    }
    {
      if (section == "fiber") {
        if ($0 ~ /^[[:space:]]*listening_addr:[[:space:]]*/) {
          print "  listening_addr: \"/ip4/0.0.0.0/tcp/" p2p_port "\""
          next
        }
        if ($0 ~ /^[[:space:]]*#?[[:space:]]*announced_node_name:[[:space:]]*/) {
          if (node_name != "") {
            print "  announced_node_name: \"" node_name "\""
            wrote_node_name = 1
          } else {
            print
          }
          next
        }
        if ($0 ~ /^[[:space:]]*announced_addrs:[[:space:]]*$/) {
          if (announced_addr != "") {
            print "  announced_addrs:"
            print "    - \"" announced_addr "\""
            wrote_announced_addr = 1
          } else {
            print "  announced_addrs:"
          }
          in_announced_addrs = 1
          next
        }
        if (in_announced_addrs) {
          if ($0 ~ /^[[:space:]]*#/) {
            print
            next
          }
          if ($0 ~ /^[[:space:]]*-[[:space:]]*/) {
            print
            next
          }
          in_announced_addrs = 0
        }
      } else if (section == "rpc") {
        if ($0 ~ /^[[:space:]]*listening_addr:[[:space:]]*/) {
          print "  listening_addr: \"" rpc_bind "\""
          next
        }
      } else if (section == "ckb") {
        if ($0 ~ /^[[:space:]]*rpc_url:[[:space:]]*/) {
          print "  rpc_url: \"" ckb_rpc "\""
          next
        }
      }
      print
    }
    ' "${TEMPLATE_FILE}" > "${CONFIG_FILE}"

  echo "[fiber-node] Rendered config at ${CONFIG_FILE} from ${TEMPLATE_FILE}."
fi

# Hard testnet safety guard (always enforced on every boot, including custom configs)
if grep -Eq '^[[:space:]]*chain:[[:space:]]*mainnet[[:space:]]*$' "${CONFIG_FILE}"; then
  echo "[fiber-node] ERROR: Mainnet configuration detected in ${CONFIG_FILE}. Only CKB testnet (chain: testnet) is permitted." >&2
  exit 1
fi
if ! grep -Eq '^[[:space:]]*chain:[[:space:]]*testnet[[:space:]]*$' "${CONFIG_FILE}"; then
  echo "[fiber-node] ERROR: ${CONFIG_FILE} must explicitly set chain: testnet." >&2
  exit 1
fi

if [ "${DRY_RUN_RENDER}" = "1" ]; then
  echo "[fiber-node] Dry-run render complete (config=${CONFIG_FILE}, key=${KEY_FILE})."
  exit 0
fi

shift # remove leading "fnn"
echo "[fiber-node] Starting fnn (name=${FIBER_NODE_NAME:-unnamed}, chain=testnet, rpc=${EFFECTIVE_RPC_BIND}, p2p=${FIBER_P2P_PORT}, home=${FIBER_HOME})"
exec fnn -c "${CONFIG_FILE}" -d "${FIBER_HOME}" --rpc-listening-addr "${EFFECTIVE_RPC_BIND}" "$@"
