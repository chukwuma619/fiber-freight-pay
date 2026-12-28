#!/usr/bin/env bash
set -euo pipefail

# Connects `fiber-node` (forwarder) to `carrier-fiber` when running:
#   docker compose --profile carrier-demo up -d --build

NO_PROXY="127.0.0.1,localhost"
export NO_PROXY

CARRIER_CONTAINER="$(docker compose ps -q carrier-fiber)"
if [ -z "${CARRIER_CONTAINER}" ]; then
  echo "ERROR: carrier-fiber container is not running. Start it with: docker compose --profile carrier-demo up -d --build" >&2
  exit 1
fi

CARRIER_IP="$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "${CARRIER_CONTAINER}" | awk '{print $1}')"
if [ -z "${CARRIER_IP}" ]; then
  echo "ERROR: Could not determine IPv4 address for carrier-fiber." >&2
  exit 1
fi

CARRIER_INFO="$(docker compose exec -T -e NO_PROXY=127.0.0.1,localhost carrier-fiber fnn-cli --url http://carrier-fiber:8227 -o json info)"
CARRIER_PUBKEY="$(printf '%s\n' "${CARRIER_INFO}" | python3 -c 'import json,sys; print(json.load(sys.stdin)["pubkey"])')"

echo "Connecting fiber-node -> carrier-fiber (${CARRIER_PUBKEY} at /ip4/${CARRIER_IP}/tcp/8228)..."
docker compose exec -T -e NO_PROXY=127.0.0.1,localhost fiber-node \
  fnn-cli --url http://fiber-node:8227 peer connect_peer \
  --pubkey "${CARRIER_PUBKEY}" \
  --address "/ip4/${CARRIER_IP}/tcp/8228" \
  --save true

echo "Connected. Next, open a channel (example: 500 Test CKB):"
echo "  ./services/fiber-node/scripts/fiber-ops.sh open-channel ${CARRIER_PUBKEY} 500 false"
