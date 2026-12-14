#!/usr/bin/env bash
# ==============================================================================
# AtlasBasket VM Firewall & Tunnel Isolation Script
# Target Host: AtlasBasket Ubuntu VM (192.168.122.90 on KVM bridge virbr0)
#
# Purpose:
#   Restrict Docker-published API ports (3001-3005) so ONLY:
#     - Loopback (127.0.0.1)
#     - Cloudflare Tunnel host bridge (192.168.122.1, serversforplan)
#     - Internal Docker bridge / container subnets
#   can connect directly to ports 3001-3005, while leaving SSH (22), outbound
#   GitHub Actions runner traffic (443), DNS, and Postgres/Redis untouched.
#
# Usage:
#   sudo bash backend/scripts/harden-vm-firewall.sh --dry-run
#   sudo bash backend/scripts/harden-vm-firewall.sh --apply
#   sudo bash backend/scripts/harden-vm-firewall.sh --rollback
# ==============================================================================

set -euo pipefail

MODE="${1:---dry-run}"
CLOUDFLARED_HOST_IP="${CLOUDFLARED_HOST_IP:-192.168.122.1}"
VM_BIND_IP="${HOST_BIND_IP:-192.168.122.90}"
API_PORTS="3001:3005"
CHAIN_NAME="ATLASBASKET-API-ISOLATION"

log() { echo "[Firewall] $*"; }

if [ "$MODE" != "--dry-run" ] && [ "$MODE" != "--apply" ] && [ "$MODE" != "--rollback" ]; then
  echo "Usage: $0 [--dry-run | --apply | --rollback]" >&2
  exit 1
fi

run_cmd() {
  if [ "$MODE" = "--dry-run" ]; then
    echo "DRY-RUN: $*"
  else
    eval "$@"
  fi
}

if [ "$MODE" = "--rollback" ]; then
  log "Rolling back DOCKER-USER isolation jump and flushing ${CHAIN_NAME}..."
  if iptables -C DOCKER-USER -j "${CHAIN_NAME}" 2>/dev/null; then
    iptables -D DOCKER-USER -j "${CHAIN_NAME}"
  fi
  if iptables -L "${CHAIN_NAME}" -n >/dev/null 2>&1; then
    iptables -F "${CHAIN_NAME}"
    iptables -X "${CHAIN_NAME}"
  fi
  log "Rollback completed safely."
  exit 0
fi

log "Configuring idempotent DOCKER-USER firewall isolation (${MODE})..."
log "Allowed peer for ports ${API_PORTS}: loopback, ${CLOUDFLARED_HOST_IP}, and Docker bridge return traffic."

if [ "$MODE" = "--apply" ]; then
  iptables -N "${CHAIN_NAME}" 2>/dev/null || iptables -F "${CHAIN_NAME}"
else
  echo "DRY-RUN: iptables -N ${CHAIN_NAME} 2>/dev/null || iptables -F ${CHAIN_NAME}"
fi

# Always permit return traffic and local loopback
run_cmd "iptables -A ${CHAIN_NAME} -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN"
run_cmd "iptables -A ${CHAIN_NAME} -i lo -j RETURN"

# Permit Cloudflare Tunnel host (serversforplan) -> VM API ports
run_cmd "iptables -A ${CHAIN_NAME} -s ${CLOUDFLARED_HOST_IP}/32 -p tcp -m multiport --dports 3001,3002,3003,3004,3005 -j RETURN"

# Permit local VM health checks hitting HOST_BIND_IP from within the VM itself
run_cmd "iptables -A ${CHAIN_NAME} -s ${VM_BIND_IP}/32 -p tcp -m multiport --dports 3001,3002,3003,3004,3005 -j RETURN"

# Permit intra-Docker network communications (Postgres/Redis/containers on bridge)
run_cmd "iptables -A ${CHAIN_NAME} -i br-+ -j RETURN"
run_cmd "iptables -A ${CHAIN_NAME} -i docker0 -j RETURN"

# Drop all other direct external connections to backend API ports 3001-3005
run_cmd "iptables -A ${CHAIN_NAME} -d ${VM_BIND_IP}/32 -p tcp -m multiport --dports 3001,3002,3003,3004,3005 -j DROP"
run_cmd "iptables -A ${CHAIN_NAME} -j RETURN"

if [ "$MODE" = "--apply" ]; then
  if ! iptables -C DOCKER-USER -j "${CHAIN_NAME}" 2>/dev/null; then
    iptables -I DOCKER-USER 1 -j "${CHAIN_NAME}"
  fi
  log "Applied successfully. Current DOCKER-USER rules:"
  iptables -L DOCKER-USER -n --line-numbers
  iptables -L "${CHAIN_NAME}" -n --line-numbers
else
  echo "DRY-RUN: iptables -C DOCKER-USER -j ${CHAIN_NAME} || iptables -I DOCKER-USER 1 -j ${CHAIN_NAME}"
fi
