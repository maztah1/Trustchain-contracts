#![no_std]

use shared_types::{
    is_admin, DriverPreferenceUpdatedEvent, EscrowContractUpdatedEvent, TrustchainError,
    PendingPeerContractChange, StorageKey,
};

// Settlement contract for cross-border currency swaps through an admin-configured router.

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, Address, Env, IntoVal,
    Symbol,
};

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    EscrowContract,
    PendingEscrowContract,
    /// Trusted swap-router contract used by `execute_settlement_swap`.
    SwapRouter,
    /// Queued swap-router rotation awaiting timelock confirmation (Issue #257).
    PendingSwapRouter,
    /// Per-driver preferred payout asset recorded via
    /// `set_driver_preference` (Issue #459).
    DriverPreference(Address),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum SettlementError {
    SwapNotImplemented = 1,
    SwapRouterNotConfigured = 2,
    InvalidSwapParameters = 3,
    SwapOutputBelowMinimum = 4,
    InsufficientSwapBalance = 5,
    SwapInputNotConsumed = 6,
    InvalidSwapDeadline = 7,
    /// The requested payout token does not implement the token interface.
    InvalidPreferenceToken = 8,
}

#[contract]
pub struct SettlementContract;

/// Basis-point denominator used for slippage math.
const BPS_DENOMINATOR: u128 = 10_000;

/// Derive the minimum acceptable destination-token output from an authenticated
/// expected destination amount (already expressed in destination-token units,
/// i.e. accounting for the pair's price and destination decimals) and a
/// slippage tolerance in basis points (Issue #134).
///
/// `expected_out` must come from a trusted router/oracle quote, never from the
/// input amount, so that pairs with different prices or decimals are handled
/// correctly. The result is `expected_out * (10_000 - slippage_bps) / 10_000`,
/// rounded down so the minimum is never stricter than the configured limit.
fn min_output_from_quote(expected_out: u128, slippage_bps: u32) -> u128 {
    let bps = slippage_bps as u128;
    if bps >= BPS_DENOMINATOR {
        return 0;
    }
    expected_out.saturating_mul(BPS_DENOMINATOR - bps) / BPS_DENOMINATOR
}

#[contractimpl]
impl SettlementContract {
    /// Initialize the settlement contract
    pub fn init(env: Env, admin: Address, escrow_contract: Address) {
        if env.storage().instance().has(&StorageKey::Admin) {
            panic_with_error!(&env, TrustchainError::AlreadyInitialized);
        }
        admin.require_auth();
        // Issue #94: admin/escrow_contract must be distinct, non-self addresses.
        shared_types::validate_init_addresses(&env, &[&admin, &escrow_contract]);
        env.storage().instance().set(&StorageKey::Admin, &admin);
        env.storage().instance().set(&DataKey::EscrowContract, &escrow_contract);
        env.storage()
            .instance()
            .extend_ttl(shared_types::ttl::LEDGER_TTL_THRESHOLD, shared_types::ttl::LEDGER_TTL_EXTEND_TO);
    }

    /// Get the settlement contract administrator.
    pub fn get_admin(env: Env) -> Address {
        env.storage()
            .instance()
            .extend_ttl(shared_types::ttl::LEDGER_TTL_THRESHOLD, shared_types::ttl::LEDGER_TTL_EXTEND_TO);
        env.storage()
            .instance()
            .get(&StorageKey::Admin)
            .unwrap_or_else(|| panic_with_error!(&env, TrustchainError::NotInitialized))
    }

    /// Propose an escrow contract address. Admin only; it takes effect after
    /// a three-day review period and separate confirmation.
    ///
    /// Emits `escrow_contract_updated` so off-chain indexers can track
    /// escrow rotations (Issue #588).
    pub fn set_escrow_contract(env: Env, admin: Address, new_escrow: Address) {
        admin.require_auth();
        let stored_admin = env
            .storage()
            .instance()
            .get(&StorageKey::Admin)
            .unwrap_or_else(|| panic_with_error!(&env, TrustchainError::NotInitialized));
        if admin != stored_admin {
            panic_with_error!(&env, TrustchainError::Unauthorized);
        }
        let activates_at = env
            .ledger()
            .timestamp()
            .saturating_add(shared_types::PEER_CONTRACT_CHANGE_TIMELOCK_SECONDS);
        env.storage().instance().set(
            &DataKey::PendingEscrowContract,
            &PendingPeerContractChange {
                address: new_escrow.clone(),
                proposed_by: admin.clone(),
                activates_at,
            },
        );
        env.storage()
            .instance()
            .extend_ttl(shared_types::ttl::LEDGER_TTL_THRESHOLD, shared_types::ttl::LEDGER_TTL_EXTEND_TO);

        env.events().publish(
            (soroban_sdk::Symbol::new(&env, "escrow_contract_change_proposed"),),
            (admin, new_escrow, activates_at),
        );
    }

    pub fn confirm_escrow_contract(env: Env) {
        let pending: PendingPeerContractChange = env
            .storage()
            .instance()
            .get(&DataKey::PendingEscrowContract)
            .unwrap_or_else(|| panic_with_error!(&env, TrustchainError::NoPendingContractChange));
        if env.ledger().timestamp() < pending.activates_at {
            panic_with_error!(&env, TrustchainError::ContractChangeTimelockNotElapsed);
        }
        env.storage()
            .instance()
            .set(&DataKey::EscrowContract, &pending.address);
        env.storage()
            .instance()
            .remove(&DataKey::PendingEscrowContract);
        env.storage()
            .instance()
            .extend_ttl(shared_types::ttl::LEDGER_TTL_THRESHOLD, shared_types::ttl::LEDGER_TTL_EXTEND_TO);
        env.events().publish(
            (shared_types::events::escrow_contract_updated(&env),),
            EscrowContractUpdatedEvent {
                admin: pending.proposed_by,
                new_escrow: pending.address,
            },
        );
    }

    pub fn get_pending_escrow_contract(env: Env) -> Option<PendingPeerContractChange> {
        env.storage()
            .instance()
            .get(&DataKey::PendingEscrowContract)
    }

    /// Get the configured escrow contract address.
    pub fn get_escrow_contract(env: Env) -> Address {
        env.storage()
            .instance()
            .extend_ttl(shared_types::ttl::LEDGER_TTL_THRESHOLD, shared_types::ttl::LEDGER_TTL_EXTEND_TO);
        env.storage()
            .instance()
            .get(&DataKey::EscrowContract)
            .unwrap_or_else(|| panic_with_error!(&env, TrustchainError::NotInitialized))
    }

    /// Set the trusted swap-router contract. Admin only.
    ///
    /// The router must implement `swap_exact_tokens_for_tokens` with the
    /// argument and return-value contract used by `execute_settlement_swap`.
    ///
    /// Issue #257: the router is validated against self, admin, and escrow
    /// addresses. Initial configuration (while `SwapRouter` is unset) applies
    /// immediately; rotating an already-configured router queues a
    /// `PendingPeerContractChange` that must be confirmed after
    /// `PEER_CONTRACT_CHANGE_TIMELOCK_SECONDS`.
    ///
    /// Emits `swap_router_updated` with actor, old router, and new router so
    /// off-chain monitors can observe every routing change without polling
    /// storage (Issue #132).
    pub fn set_swap_router(env: Env, admin: Address, router: Address) {
        admin.require_auth();
        if !shared_types::is_admin(&env, &admin) {
            panic_with_error!(&env, TrustchainError::Unauthorized);
        }
        // Issue #257: reject self-referential and role-colliding router addresses.
        if router == env.current_contract_address() || router == admin {
            panic_with_error!(&env, TrustchainError::InvalidAddress);
        }
        if let Some(escrow) = env
            .storage()
            .instance()
            .get::<DataKey, Address>(&DataKey::EscrowContract)
        {
            if router == escrow {
                panic_with_error!(&env, TrustchainError::InvalidAddress);
            }
        }
        let old_router: Option<Address> = env.storage().instance().get(&DataKey::SwapRouter);
        if old_router.is_some() {
            // Rotating an active router: queue a timelocked proposal instead of
            // overwriting immediately.
            let activates_at = env
                .ledger()
                .timestamp()
                .saturating_add(shared_types::PEER_CONTRACT_CHANGE_TIMELOCK_SECONDS);
            env.storage().instance().set(
                &DataKey::PendingSwapRouter,
                &PendingPeerContractChange {
                    address: router.clone(),
                    proposed_by: admin.clone(),
                    activates_at,
                },
            );
            env.storage().instance().extend_ttl(
                shared_types::ttl::LEDGER_TTL_THRESHOLD,
                shared_types::ttl::LEDGER_TTL_EXTEND_TO,
            );
            env.events().publish(
                (soroban_sdk::Symbol::new(&env, "swap_router_change_proposed"),),
                (admin, router, activates_at),
            );
            return;
        }
        env.storage().instance().set(&DataKey::SwapRouter, &router);
        env.storage().instance().extend_ttl(
            shared_types::ttl::LEDGER_TTL_THRESHOLD,
            shared_types::ttl::LEDGER_TTL_EXTEND_TO,
        );
        env.events().publish(
            (shared_types::events::swap_router_updated(&env),),
            SwapRouterUpdatedEvent {
                admin,
                old_router,
                new_router: router,
            },
        );
    }

    /// Confirm a queued swap-router rotation once its timelock has elapsed.
    pub fn confirm_swap_router(env: Env) {
        let pending: PendingPeerContractChange = env
            .storage()
            .instance()
            .get(&DataKey::PendingSwapRouter)
            .unwrap_or_else(|| panic_with_error!(&env, TrustchainError::NoPendingContractChange));
        if env.ledger().timestamp() < pending.activates_at {
            panic_with_error!(&env, TrustchainError::ContractChangeTimelockNotElapsed);
        }
        let old_router: Option<Address> = env.storage().instance().get(&DataKey::SwapRouter);
        env.storage()
            .instance()
            .set(&DataKey::SwapRouter, &pending.address);
        env.storage()
            .instance()
            .remove(&DataKey::PendingSwapRouter);
        env.storage().instance().extend_ttl(
            shared_types::ttl::LEDGER_TTL_THRESHOLD,
            shared_types::ttl::LEDGER_TTL_EXTEND_TO,
        );
        env.events().publish(
            (shared_types::events::swap_router_updated(&env),),
            SwapRouterUpdatedEvent {
                admin: pending.proposed_by,
                old_router,
                new_router: pending.address,
            },
        );
    }

    /// Cancel a pending swap-router rotation before confirmation. Admin only.
    pub fn cancel_swap_router_change(env: Env, admin: Address) {
        admin.require_auth();
        if !shared_types::is_admin(&env, &admin) {
            panic_with_error!(&env, TrustchainError::Unauthorized);
        }
        if !env.storage().instance().has(&DataKey::PendingSwapRouter) {
            panic_with_error!(&env, TrustchainError::NoPendingContractChange);
        }
        env.storage().instance().remove(&DataKey::PendingSwapRouter);
        env.storage().instance().extend_ttl(
            shared_types::ttl::LEDGER_TTL_THRESHOLD,
            shared_types::ttl::LEDGER_TTL_EXTEND_TO,
        );
        env.events().publish(
            (soroban_sdk::Symbol::new(&env, "swap_router_change_cancelled"),),
            (admin,),
        );
    }

    /// Inspect the pending swap-router rotation, if any.
    pub fn get_pending_swap_router(env: Env) -> Option<PendingPeerContractChange> {
        env.storage().instance().get(&DataKey::PendingSwapRouter)
    }

    /// Get the configured swap-router contract.
    pub fn get_swap_router(env: Env) -> Option<Address> {
        env.storage().instance().get(&DataKey::SwapRouter)
    }

    /// Record the asset a driver wants to be paid in.
    ///
    /// Any driver may set (or overwrite) their own preference; the caller must
    /// authenticate as the driver. Stored in persistent storage so the entry
    /// survives independently of the contract's instance entry, and both the
    /// preference and instance-entry TTLs are extended on every write (Issue #459).
    ///
    /// `to_token` must be a deployed contract implementing the token interface:
    /// it is probed via `decimals()` and `balance()` before anything is
    /// persisted, and anything else (an account address, a missing contract,
    /// or a non-token contract) is rejected with `InvalidPreferenceToken`, so
    /// a bad preference can never make later payouts revert.
    ///
    /// Emits `driver_preference_updated` so indexers can track preference
    /// changes (Issue #589).
    pub fn set_driver_preference(env: Env, driver: Address, to_token: Address) {
        driver.require_auth();
        if !is_token_contrac

    /// Validates the preference token with `is_token_contract()` before anything is
    /// persisted, and anything else (an account address, a missing contract,
    /// or a non-token contract) is rejected with `InvalidPreferenceToken`, so
    /// a bad preference can never make later payouts revert.
    ///
    /// Emits `driver_preference_updated` so indexers can track preference
    /// changes (Issue #589).
    pub fn set_driver_preference(env: Env, driver: Address, to_token: Address) {
        driver.require_auth();
        if !is_token_contract(&env, &to_token) {
            panic_with_error!(&env, SettlementError::InvalidPreferenceToken);
        }

