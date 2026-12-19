#!/bin/bash

# Trustchain-contracts - Initialization Script
# Usage: ./initialize-all-contracts.sh [testnet|mainnet]

set -e

NETWORK=${1:-testnet}
case "$NETWORK" in
    testnet|mainnet|futurenet) ;;
    *)
        echo "❌ Unsupported network: '$NETWORK'" >&2
        echo "   Valid networks: testnet, mainnet, futurenet" >&2
        exit 1
        ;;
esac
# Mode: "init" (default) runs the full initialization + peer-contract
# proposal flow below. "confirm-peers" instead confirms every timelocked
# peer-contract pointer that was proposed by an earlier "init" run, once the
# PEER_CONTRACT_CHANGE_TIMELOCK_SECONDS review period has elapsed.
MODE=${2:-init}
# Name of the Stellar CLI identity every deploy/initialize script signs with.
# Overridable, but the default must match the identity provisioned by
# .github/workflows/deploy-testnet.yml and documented in docs/DEPLOYMENT.md.
DEPLOYER_IDENTITY="${DEPLOYER_IDENTITY:-deployer}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
CONTRACT_IDS_FILE="$PROJECT_ROOT/contract-ids-$NETWORK.json"

echo "🔧 Initializing Trustchain-contracts"
echo "======================================"
echo "Network: $NETWORK"
echo ""

# Check if contract IDs file exists
if [ ! -f "$CONTRACT_IDS_FILE" ]; then
    echo "❌ Contract IDs file not found: $CONTRACT_IDS_FILE"
    echo "Please deploy contracts first using deploy-all-contracts.sh"
    exit 1
fi

# Load environment variables
if [ -f "$PROJECT_ROOT/.env" ]; then
    source "$PROJECT_ROOT/.env"
else
    echo "⚠️  No .env file found. Using defaults."
fi

# Verify the signing identity exists before any invoke is attempted.
if ! stellar keys address "$DEPLOYER_IDENTITY" &> /dev/null; then
    echo "❌ Stellar CLI identity '$DEPLOYER_IDENTITY' not found."
    echo "   Every deploy/initialize script signs with it (--source $DEPLOYER_IDENTITY)."
    echo "   • CI: the 'Configure deployer identity' step in"
    echo "     .github/workflows/deploy-testnet.yml provisions it from the"
    echo "     CONTRACT_DEPLOYER_SECRET secret (environment secret"
    echo "     TESTNET_DEPLOYER_SECRET)."
    echo "   • Local: create it once with"
    echo "       stellar keys generate $DEPLOYER_IDENTITY --network $NETWORK"
    echo "     or import an existing key with"
    echo "       stellar keys add $DEPLOYER_IDENTITY --secret-key"
    exit 1
fi

# Parse contract IDs from JSON.
#
# Previously this grepped "$1": "..." over the whole file, which only
# happened to work because the manifest's top-level keys (network,
# deployed_at, deployer_address) never collide with a contract name. That
# breaks the moment the "contracts" object is nested inside anything else,
# or a sibling top-level key reuses a contract's name (e.g. a future
# "previous_contracts" block) - the regex can't tell which object a match
# came from. Instead, first isolate the body of the top-level "contracts"
# object (from its opening "{" to its matching closing "}", tracking brace
# depth) and only look up keys inside that slice.
CONTRACTS_BLOCK=$(awk '
    /"contracts"[[:space:]]*:[[:space:]]*\{/ { in_block=1 }
    in_block {
        for (i = 1; i <= length($0); i++) {
            c = substr($0, i, 1)
            if (c == "{") { depth++; if (depth == 1) next }
            if (c == "}") {
                depth--
                if (depth == 0) { in_block = 0; exit }
            }
        }
        if (in_block) print
    }
' "$CONTRACT_IDS_FILE")

get_contract_id() {
    echo "$CONTRACTS_BLOCK" | grep -o "\"$1\"[[:space:]]*:[[:space:]]*\"[^\"]*\"" | grep -o '"[^"]*"$' | tr -d '"'
}

ESCROW_ID=$(get_contract_id "escrow_contract")
DELIVERY_ID=$(get_contract_id "delivery_contract")
DISPUTE_ID=$(get_contract_id "dispute_resolution_contract")
FLEET_ID=$(get_contract_id "fleet_management_contract")
IDENTITY_ID=$(get_contract_id "identity_reputation_contract")
SETTLEMENT_ID=$(get_contract_id "settlement_contract")

for contract in \
    "escrow_contract:$ESCROW_ID" \
    "delivery_contract:$DELIVERY_ID" \
    "dispute_resolution_contract:$DISPUTE_ID" \
    "fleet_management_contract:$FLEET_ID" \
    "identity_reputation_contract:$IDENTITY_ID" \
    "settlement_contract:$SETTLEMENT_ID"; do
    if [ -z "${contract#*:}" ]; then
        echo "❌ ${contract%%:*} ID not found in $CONTRACT_IDS_FILE"
        exit 1
    fi
done

if [ -z "$ADMIN_ADDRESS" ] || [ -z "$TOKEN_ADDRESS" ]; then
    echo "❌ ADMIN_ADDRESS and TOKEN_ADDRESS must be set (in .env or the environment)"
    exit 1
fi

invoke_contract() {
    local contract_id=$1
    shift
    stellar contract invoke \
        --id "$contract_id" \
        --source "$DEPLOYER_IDENTITY" \
        --network "$NETWORK" \
        -- "$@"
}

# Issue #93: every contract's init() panics with AlreadyInitialized on a
# second call, and this script runs under `set -e`, so a failure partway
# through (e.g. step 3's init rejected on-chain) previously left no way to
# resume: re-running from the top would hit AlreadyInitialized on step 1 and
# abort again before ever reaching the steps that still need to run.
#
# is_contract_initialized() probes each contract's own read-only accessor
# (get_admin on every contract here) to find out, independent of this
# script's own state, whether that specific contract was already
# initialized on-chain. init_if_needed() uses that to skip contracts already
# done and only run init on the ones still pending, so re-running the script
# after a partial failure resumes instead of erroring or double-initializing.
is_contract_initialized() {
    local contract_id=$1
    stellar contract invoke \
        --id "$contract_id" \
        --source "$DEPLOYER_IDENTITY" \
        --network "$NETWORK" \
        -- get_admin &> /dev/null
}

init_if_needed() {
    local label=$1
    local contract_id=$2
    shift 2
    if is_contract_initialized "$contract_id"; then
        echo "✓ $label already initialized (resuming — skipped)"
    else
        echo "Initializing $label..."
        invoke_contract "$contract_id" "$@"
        echo "✓ $label initialized"
    fi
}

DISPUTE_TIME_LIMIT=${DISPUTE_TIME_LIMIT:-86400}
DISPUTE_RESOLUTION_LIMIT=${DISPUTE_RESOLUTION_LIMIT:-86400}

if [ "$MODE" = "confirm-peers" ]; then
    echo "🔐 Confirming timelocked peer-contract pointers on $NETWORK..."
    echo ""

    echo "Confirming Delivery Contract's escrow_contract..."
    invoke_contract "$DELIVERY_ID" confirm_escrow_contract
    echo "✓ Delivery's escrow_contract confirmed"

    echo "Confirming Dispute Resolution Contract's delivery_contract..."
    invoke_contract "$DISPUTE_ID" confirm_delivery_contract
    echo "✓ Dispute resolution's delivery_contract confirmed"

    echo "Confirming Dispute Resolution Contract's escrow_contract..."
    invoke_contract "$DISPUTE_ID" confirm_escrow_contract
    echo "✓ Dispute resolution's escrow_contract confirmed"

    echo "Confirming Fleet Management Contract's escrow_contract..."
    invoke_contract "$FLEET_ID" confirm_escrow_contract
    echo "✓ Fleet management's escrow_contract confirmed"

    echo "Confirming Fleet Management Contract's identity_contract..."
    invoke_contract "$FLEET_ID" confirm_identity_contract
    echo "✓ Fleet management's identity_contract confirmed"

    echo "Confirming Identity Reputation Contract's delivery_contract..."
    invoke_contract "$IDENTITY_ID" confirm_delivery_contract
    echo "✓ Identity reputation's delivery_contract confirmed"

    echo "Confirming Settlement Contract's escrow_contract..."
    invoke_contract "$SETTLEMENT_ID" confirm_escrow_contract
    echo "✓ Settlement's escrow_contract confirmed"

    echo "Confirming Escrow Contract's delivery_contract..."
    invoke_contract "$ESCROW_ID" confirm_delivery_contract
    echo "✓ Escrow's delivery_contract confirmed"

    echo "Confirming Escrow Contract's settlement_contract..."
    invoke_contract "$ESCROW_ID" confirm_settlement_contract
    echo "✓ Escrow's settlement_contract confirmed"

    echo ""
    echo "🔎 Verifying active peer pointers against manifest..."
    ACTIVE_SETTLEMENT_ESCROW=$(invoke_contract "$SETTLEMENT_ID" get_escrow_contract | tr -d '"')
    ACTIVE_ESCROW_SETTLEMENT=$(invoke_contract "$ESCROW_ID" get_settlement_contract | tr -d '"')
    if [ "$ACTIVE_SETTLEMENT_ESCROW" != "$ESCROW_ID" ]; then
        echo "❌ Settlement's active escrow_contract ($ACTIVE_SETTLEMENT_ESCROW) != manifest ($ESCROW_ID)"
        exit 1
    fi
    if [ "$ACTIVE_ESCROW_SETTLEMENT" != "$SETTLEMENT_ID" ]; then
        echo "❌ Escrow's active settlement_contract ($ACTIVE_ESCROW_SETTLEMENT) != manifest ($SETTLEMENT_ID)"
        exit 1
    fi
    echo "✓ Peer pair verified: settlement.escrow=$ACTIVE_SETTLEMENT_ESCROW, escrow.settlement=$ACTIVE_ESCROW_SETTLEMENT"

    echo ""
    echo "✅ All timelocked peer-contract pointers confirmed!"
    exit 0
fi

echo "Escrow Contract: $ESCROW_ID"
echo "Delivery Contract: $DELIVERY_ID"
echo "Dispute Resolution Contract: $DISPUTE_ID"
echo "Fleet Management Contract: $FLEET_ID"
echo "Identity Reputation Contract: $IDENTITY_ID"
echo "Settlement Contract: $SETTLEMENT_ID"
echo ""

# Initialize each contract if not already initialized.
init_if_needed "Escrow Contract" "$ESCROW_ID" init \
    --admin "$ADMIN_ADDRESS" \
    --token "$TOKEN_ADDRESS"

init_if_needed "Delivery Contract" "$DELIVERY_ID" init \
    --admin "$ADMIN_ADDRESS"

init_if_needed "Dispute Resolution Contract" "$DISPUTE_ID" init \
    --admin "$ADMIN_ADDRESS" \
    --time_limit "$DISPUTE_TIME_LIMIT" \
    --resolution_limit "$DISPUTE_RESOLUTION_LIMIT"

init_if_needed "Fleet Management Contract" "$FLEET_ID" init \
    --admin "$ADMIN_ADDRESS"

init_if_needed "Identity Reputation Contract" "$IDENTITY_ID" init \
    --admin "$ADMIN_ADDRESS"

init_if_needed "Settlement Contract" "$SETTLEMENT_ID" init \
    --admin "$ADMIN_ADDRESS"

echo ""
echo "🔗 Wiring peer contracts (proposals)..."

# Delivery -> Escrow
invoke_contract "$DELIVERY_ID" propose_escrow_contract --new_escrow_contract "$ESCROW_ID"
echo "✓ Delivery's escrow_contract proposed"

# Dispute -> Delivery, Escrow
invoke_contract "$DISPUTE_ID" propose_delivery_contract --new_delivery_contract "$DELIVERY_ID"
echo "✓ Dispute resolution's delivery_contract proposed"
invoke_contract "$DISPUTE_ID" propose_escrow_contract --new_escrow_contract "$ESCROW_ID"
echo "✓ Dispute resolution's escrow_contract proposed"

# Fleet -> Escrow, Identity
invoke_contract "$FLEET_ID" propose_escrow_contract --new_escrow_contract "$ESCROW_ID"
echo "✓ Fleet management's escrow_contract proposed"
invoke_contract "$FLEET_ID" propose_identity_contract --new_identity_contract "$IDENTITY_ID"
echo "✓ Fleet management's identity_contract proposed"

# Identity -> Delivery
invoke_contract "$IDENTITY_ID" propose_delivery_contract --new_delivery_contract "$DELIVERY_ID"
echo "✓ Identity reputation's delivery_contract proposed"

# Settlement -> Escrow
invoke_contract "$SETTLEMENT_ID" propose_escrow_contract --new_escrow_contract "$ESCROW_ID"
echo "✓ Settlement's escrow_contract proposed"

# Escrow -> Delivery, Settlement
invoke_contract "$ESCROW_ID" propose_delivery_contract --new_delivery_contract "$DELIVERY_ID"
echo "✓ Escrow's delivery_contract proposed"
invoke_contract "$ESCROW_ID" propose_settlement_contract --new_settlement_contract "$SETTLEMENT_ID"
echo "✓ Escrow's settlement_contract proposed"

echo ""
echo "✅ Initialization complete!"
echo ""
echo "⏳ Peer-contract pointers are timelocked. After the review period,"
echo "   run: ./scripts/initialize-all-contracts.sh $NETWORK confirm-peers"
echo ""
echo "Manifest peer pair:"
echo "  settlement.escrow_contract = $ESCROW_ID"
echo "  escrow.settlement_contract = $SETTLEMENT_ID"
