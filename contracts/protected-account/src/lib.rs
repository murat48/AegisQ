#![no_std]
//! AegisQ Protected Account — Quantum mode.
//!
//! A Soroban custom account whose only spending authority is an ML-DSA-65 key,
//! verified with the native Protocol 30 host function (CAP-0087). After the
//! signature verifies, every authorization context is checked against
//! enforceable policy:
//!
//! * only `transfer` on allow-listed token contracts may move funds;
//! * the recipient must not carry a live HIGH/CRITICAL attestation in the
//!   AegisQ security registry;
//! * per-transaction and daily cumulative limits apply (accounted atomically
//!   inside `__check_auth`, so a failed transaction rolls the spend back);
//! * any other external call (approve, burn, arbitrary invocation, contract
//!   creation) is refused, so there is no generic bypass path.
//!
//! Payments above `max_per_tx` cannot be authorized directly. They go through
//! the built-in approval manager instead: the owner opens a request (ML-DSA),
//! distinct approvers from the policy approve the exact intent hash
//! (`require_auth`, so passkey smart wallets work as approvers too), and the
//! owner executes it (ML-DSA again). Execution re-checks freeze, policy version,
//! expiry, token allow-list, registry and daily limit, and marks the request
//! executed before the account itself calls `transfer`, so it runs once.
//!
//! Hybrid mode: with a passkey registered, every authorization additionally
//! needs a WebAuthn (secp256r1) assertion whose challenge is the same Soroban
//! signature payload the ML-DSA signature covers. The contract checks the
//! challenge, the user-presence and user-verification flags and the relying
//! party id hash before verifying the P-256 signature. Both factors are
//! required; neither can replace the other.
//!
//! USD limit (optional, code v4): the policy can name a SEP-40 price feed
//! (Reflector). A direct transfer whose USD value at the feed's latest price
//! exceeds `max_per_tx_usd` needs the approval manager, exactly like a
//! transfer above `max_per_tx`. Valuation fails closed: an unmapped token, a
//! missing, non-positive or stale price refuses the direct transfer
//! (`PriceUnavailable` / `PriceStale`); the approval manager stays available
//! as the explicitly authorized review path.
//!
//! Recovery (code v5): an optional second ML-DSA-65 key, kept offline, can
//! start a key replacement. `begin_recovery` verifies a recovery signature
//! over the new key and a nonce, then waits a timelock chosen by the owner
//! (`delay`, at least `MIN_RECOVERY_DELAY`). During the wait the current key
//! can cancel it (`cancel_recovery`, ML-DSA). After the wait anyone may call
//! `finish_recovery`, which installs the new key and removes the passkey, so
//! a lost device cannot keep the account locked. No classical key is involved:
//! the recovery path is post-quantum too.
//!
//! The contract has no upgrade entry point. Key rotation and policy changes are
//! self-calls and therefore also require an ML-DSA signature; there is no
//! classical signer to fall back to. The guardian can only freeze.

use soroban_sdk::{
    auth::{Context, ContractContext, CustomAccountInterface},
    contract, contractclient, contracterror, contractimpl, contracttype,
    crypto::Hash,
    panic_with_error, symbol_short,
    token::TokenClient,
    xdr::ToXdr,
    Address, Bytes, BytesN, Env, Symbol, TryFromVal, Val, Vec,
};

/// ML-DSA context string (FIPS 204 `ctx`): domain separation for AegisQ auth.
pub const ML_DSA_CONTEXT: &[u8] = b"AegisQ/v1/soroban-auth";
/// Prefix of the signed message.
pub const MSG_DOMAIN: &[u8] = b"AEGISQ-AUTH-V1";

/// Domain prefix of the approval intent hash.
pub const INTENT_DOMAIN: &[u8] = b"AEGISQ-INTENT-V1";
/// Longest allowed approval window (7 days).
pub const MAX_REQUEST_TTL_SECS: u64 = 7 * 86_400;
pub const MAX_APPROVERS: u32 = 10;

/// USD amounts in the policy use 7 decimals (like XLM stroops).
pub const USD_DECIMALS: u32 = 7;
/// Longest accepted price age bound (1 day).
pub const MAX_PRICE_AGE_LIMIT: u64 = 86_400;
pub const MAX_USD_ASSETS: u32 = 10;

/// ML-DSA context and message prefix of a recovery signature.
pub const RECOVERY_CONTEXT: &[u8] = b"AegisQ/v1/recovery";
pub const RECOVERY_DOMAIN: &[u8] = b"AEGISQ-RECOVER-V1";
/// Shortest allowed recovery timelock (2 minutes, so Testnet demos can finish).
pub const MIN_RECOVERY_DELAY: u64 = 120;
/// Longest allowed recovery timelock (30 days).
pub const MAX_RECOVERY_DELAY: u64 = 30 * 86_400;

pub const PK_LEN: u32 = 1952;
pub const SIG_LEN: u32 = 3309;

// ---- Registry interface (mirrors contracts/security-registry) -------------

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Classification {
    Low = 0,
    Medium = 1,
    High = 2,
    Critical = 3,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Attestation {
    pub subject: Address,
    pub classification: Classification,
    pub flags: u32,
    pub evidence_hash: BytesN<32>,
    pub publisher: Address,
    pub issued_at: u64,
    pub expires_at: u64,
    pub version: u32,
    pub revoked: bool,
}

#[allow(dead_code)]
#[contractclient(name = "RegistryClient")]
trait Registry {
    fn get(env: Env, subject: Address) -> Option<Attestation>;
}

// ---- SEP-40 price feed interface (Reflector Pulse) --------------------------

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum OracleAsset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[allow(dead_code)]
#[contractclient(name = "PriceFeedClient")]
trait PriceFeed {
    fn lastprice(env: Env, asset: OracleAsset) -> Option<PriceData>;
    fn decimals(env: Env) -> u32;
}

// ---- Account types ---------------------------------------------------------

/// How a token is priced by the feed.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UsdAsset {
    pub token: Address,
    /// Feed asset, e.g. `Other("XLM")` on Reflector's CEX/DEX feed.
    pub feed_asset: OracleAsset,
    /// Decimals of the token's base unit (7 for Stellar assets).
    pub token_decimals: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct UsdLimit {
    /// SEP-40 feed quoting in USD (Reflector).
    pub oracle: Address,
    /// Max USD value of one direct transfer, 7 decimals.
    pub max_per_tx_usd: i128,
    /// A price older than this (seconds) is stale and refused.
    pub max_price_age: u64,
    pub assets: Vec<UsdAsset>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Policy {
    /// Monotonic version; a policy change must strictly increase it.
    pub version: u32,
    /// Token contracts this account may transfer.
    pub allowed_tokens: Vec<Address>,
    /// Max amount per transfer, in the token's base units.
    pub max_per_tx: i128,
    /// Max cumulative amount per UTC day, in the token's base units.
    pub daily_limit: i128,
    /// Addresses (G… or contract accounts such as passkey wallets) that may approve requests.
    pub approvers: Vec<Address>,
    /// Distinct approvals needed to execute a request; 0 disables the approval manager.
    pub approval_threshold: u32,
    /// Optional USD limit (0 or 1 element).
    pub usd_limit: Vec<UsdLimit>,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum RequestStatus {
    Pending = 0,
    Executed = 1,
    Rejected = 2,
    Cancelled = 3,
}

/// An immutable payment intent awaiting approvals. Only `approvals` and `status` change.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentRequest {
    pub id: u64,
    pub token: Address,
    pub to: Address,
    pub amount: i128,
    pub policy_version: u32,
    pub created_at: u64,
    pub expires_at: u64,
    /// sha256(INTENT_DOMAIN || XDR((account, id, token, to, amount, policy_version, expires_at))).
    pub intent_hash: BytesN<32>,
    pub approvals: Vec<Address>,
    pub status: RequestStatus,
}

/// A registered WebAuthn credential (Hybrid mode).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Passkey {
    /// Uncompressed SEC-1 P-256 public key (0x04 || x || y).
    pub public_key: BytesN<65>,
    pub credential_id: Bytes,
    /// sha256 of the WebAuthn relying party id (the site's domain).
    pub rp_id_hash: BytesN<32>,
}

/// A WebAuthn assertion over the Soroban signature payload.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WebAuthnSig {
    pub authenticator_data: Bytes,
    pub client_data_json: Bytes,
    /// Raw r || s, low-S normalized.
    pub signature: BytesN<64>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AegisSignature {
    pub ml_dsa: BytesN<3309>,
    /// Exactly one assertion when the account has a passkey (Hybrid mode), otherwise empty.
    pub passkey: Vec<WebAuthnSig>,
}

/// Offline ML-DSA recovery key and its timelock.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RecoveryConfig {
    pub key: BytesN<1952>,
    /// Seconds between `begin_recovery` and the earliest `finish_recovery`.
    pub delay: u64,
}

/// A started recovery waiting out its timelock.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingRecovery {
    pub new_key: BytesN<1952>,
    pub started_at: u64,
    pub unlock_at: u64,
    pub nonce: u64,
}

pub const MODE_QUANTUM: u32 = 0;
pub const MODE_HYBRID: u32 = 1;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum AccError {
    Frozen = 1,
    OperationNotAllowed = 2,
    TokenNotAllowed = 3,
    RecipientBlocked = 4,
    ApprovalRequired = 5,
    DailyLimitExceeded = 6,
    InvalidAmount = 7,
    BadArguments = 8,
    PolicyDowngrade = 9,
    RequestNotFound = 10,
    RequestExpired = 11,
    NotApprover = 12,
    DuplicateApproval = 13,
    NotEnoughApprovals = 14,
    RequestClosed = 15,
    PolicyChanged = 16,
    IntentMismatch = 17,
    InvalidPolicy = 18,
    ApprovalsNotConfigured = 19,
    PasskeyRequired = 20,
    PasskeyInvalid = 21,
    PriceUnavailable = 22,
    PriceStale = 23,
    RecoveryNotConfigured = 24,
    RecoveryPending = 25,
    NoPendingRecovery = 26,
    RecoveryLocked = 27,
    InvalidRecovery = 28,
}

#[contracttype]
enum DataKey {
    PqKey,
    Registry,
    Guardian,
    Frozen,
    Policy,
    Spent(Address, u64),
    NextRequest,
    Request(u64),
    Passkey,
    Recovery,
    PendingRecovery,
    RecoveryNonce,
}

#[contract]
pub struct ProtectedAccount;

/// Message signed with ML-DSA: domain || XDR(account address) || payload.
/// `payload` is the Soroban authorization payload hash, which already binds
/// network id, nonce, signature expiration ledger and the full invocation tree
/// (token, function, from, to, amount).
pub fn auth_message(env: &Env, account: &Address, payload: &BytesN<32>) -> Bytes {
    let mut msg = Bytes::from_slice(env, MSG_DOMAIN);
    msg.append(&account.clone().to_xdr(env));
    msg.append(&Bytes::from(payload.clone()));
    msg
}

/// Message signed with the recovery key: domain || network id || XDR(account)
/// || nonce (big-endian) || new key. The nonce changes with every started
/// recovery, so a cancelled recovery signature cannot be replayed.
pub fn recovery_message(env: &Env, account: &Address, nonce: u64, new_key: &BytesN<1952>) -> Bytes {
    let mut msg = Bytes::from_slice(env, RECOVERY_DOMAIN);
    msg.append(&Bytes::from(env.ledger().network_id()));
    msg.append(&account.clone().to_xdr(env));
    msg.append(&Bytes::from_array(env, &nonce.to_be_bytes()));
    msg.append(&Bytes::from(new_key.clone()));
    msg
}

#[contractimpl]
impl ProtectedAccount {
    pub fn __constructor(
        env: Env,
        pq_key: BytesN<1952>,
        registry: Address,
        guardian: Address,
        policy: Policy,
        passkey: Option<Passkey>,
        recovery: Option<RecoveryConfig>,
    ) {
        if let Err(e) = validate_policy(&env, &policy) {
            panic_with_error!(&env, e);
        }
        let s = env.storage().instance();
        if let Some(pk) = passkey {
            if let Err(e) = validate_passkey(&pk) {
                panic_with_error!(&env, e);
            }
            s.set(&DataKey::Passkey, &pk);
        }
        if let Some(r) = recovery {
            if let Err(e) = validate_recovery(&r, &pq_key) {
                panic_with_error!(&env, e);
            }
            s.set(&DataKey::Recovery, &r);
        }
        s.set(&DataKey::PqKey, &pq_key);
        s.set(&DataKey::Registry, &registry);
        s.set(&DataKey::Guardian, &guardian);
        s.set(&DataKey::Frozen, &false);
        s.set(&DataKey::Policy, &policy);
    }

    // ---- views ----
    pub fn pq_key(env: Env) -> BytesN<1952> {
        env.storage().instance().get(&DataKey::PqKey).unwrap()
    }
    pub fn policy(env: Env) -> Policy {
        env.storage().instance().get(&DataKey::Policy).unwrap()
    }
    pub fn is_frozen(env: Env) -> bool {
        env.storage().instance().get(&DataKey::Frozen).unwrap_or(false)
    }
    pub fn passkey(env: Env) -> Option<Passkey> {
        env.storage().instance().get(&DataKey::Passkey)
    }
    /// 0 = Quantum (ML-DSA), 1 = Hybrid (passkey AND ML-DSA).
    pub fn security_mode(env: Env) -> u32 {
        if env.storage().instance().has(&DataKey::Passkey) {
            MODE_HYBRID
        } else {
            MODE_QUANTUM
        }
    }
    pub fn spent_today(env: Env, token: Address) -> i128 {
        let day = env.ledger().timestamp() / 86_400;
        env.storage()
            .temporary()
            .get(&DataKey::Spent(token, day))
            .unwrap_or(0)
    }
    /// Lets clients check their message encoding against the contract.
    pub fn auth_msg(env: Env, payload: BytesN<32>) -> Bytes {
        auth_message(&env, &env.current_contract_address(), &payload)
    }

    // ---- administration (self-auth => ML-DSA required) ----
    pub fn set_policy(env: Env, policy: Policy) -> Result<(), AccError> {
        env.current_contract_address().require_auth();
        if policy.version <= Self::policy(env.clone()).version {
            return Err(AccError::PolicyDowngrade);
        }
        validate_policy(&env, &policy)?;
        env.storage().instance().set(&DataKey::Policy, &policy);
        env.events().publish((symbol_short!("policy"),), policy.version);
        Ok(())
    }

    /// Registers or replaces the passkey (switches to Hybrid). Self-auth: needs
    /// ML-DSA, and the current passkey too if one is already registered.
    pub fn set_passkey(env: Env, passkey: Passkey) -> Result<(), AccError> {
        env.current_contract_address().require_auth();
        validate_passkey(&passkey)?;
        env.storage().instance().set(&DataKey::Passkey, &passkey);
        env.events().publish((symbol_short!("passkey"),), true);
        Ok(())
    }

    /// Back to Quantum mode. While Hybrid, this needs both factors.
    pub fn remove_passkey(env: Env) {
        env.current_contract_address().require_auth();
        env.storage().instance().remove(&DataKey::Passkey);
        env.events().publish((symbol_short!("passkey"),), false);
    }

    /// Replaces the account key. Also discards a pending recovery: the owner
    /// has just proven control, and a recovery started earlier (possibly by a
    /// thief holding the recovery key) must not overwrite the new key later.
    pub fn rotate_pq_key(env: Env, new_key: BytesN<1952>) {
        env.current_contract_address().require_auth();
        let s = env.storage().instance();
        s.set(&DataKey::PqKey, &new_key);
        s.remove(&DataKey::PendingRecovery);
        env.events().publish((symbol_short!("rotate"),), ());
    }

    // ---- recovery (code v5) ----

    pub fn recovery(env: Env) -> Option<RecoveryConfig> {
        env.storage().instance().get(&DataKey::Recovery)
    }
    pub fn pending_recovery(env: Env) -> Option<PendingRecovery> {
        env.storage().instance().get(&DataKey::PendingRecovery)
    }
    /// Nonce the next `begin_recovery` signature must cover.
    pub fn recovery_nonce(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::RecoveryNonce).unwrap_or(0)
    }
    /// Lets clients check their recovery message encoding against the contract.
    pub fn recovery_msg(env: Env, new_key: BytesN<1952>) -> Bytes {
        let nonce = Self::recovery_nonce(env.clone());
        recovery_message(&env, &env.current_contract_address(), nonce, &new_key)
    }

    /// Sets, replaces or (with `None`) removes the recovery key. Self-auth
    /// (ML-DSA). Also discards any pending recovery started with the old key.
    pub fn set_recovery(env: Env, recovery: Option<RecoveryConfig>) -> Result<(), AccError> {
        env.current_contract_address().require_auth();
        let s = env.storage().instance();
        match recovery {
            Some(r) => {
                let pk: BytesN<1952> = s.get(&DataKey::PqKey).unwrap();
                validate_recovery(&r, &pk)?;
                s.set(&DataKey::Recovery, &r);
            }
            None => s.remove(&DataKey::Recovery),
        }
        s.remove(&DataKey::PendingRecovery);
        env.events().publish((symbol_short!("recovery"), symbol_short!("set")), s.has(&DataKey::Recovery));
        Ok(())
    }

    /// Starts replacing the account key. Needs no account auth: the proof is a
    /// recovery-key ML-DSA signature over `recovery_msg(new_key)`, so any fee
    /// payer can submit it. Traps if the signature does not verify.
    pub fn begin_recovery(env: Env, new_key: BytesN<1952>, signature: BytesN<3309>) -> Result<u64, AccError> {
        let s = env.storage().instance();
        let cfg: RecoveryConfig = s.get(&DataKey::Recovery).ok_or(AccError::RecoveryNotConfigured)?;
        if s.has(&DataKey::PendingRecovery) {
            return Err(AccError::RecoveryPending);
        }
        let nonce = Self::recovery_nonce(env.clone());
        let msg = recovery_message(&env, &env.current_contract_address(), nonce, &new_key);
        env.crypto().ml_dsa_65_verify(&cfg.key, &msg, &signature, &Bytes::from_slice(&env, RECOVERY_CONTEXT));
        let now = env.ledger().timestamp();
        let unlock_at = now.checked_add(cfg.delay).ok_or(AccError::InvalidRecovery)?;
        let p = PendingRecovery { new_key, started_at: now, unlock_at, nonce };
        s.set(&DataKey::PendingRecovery, &p);
        s.set(&DataKey::RecoveryNonce, &(nonce + 1));
        env.events().publish((symbol_short!("recovery"), symbol_short!("begin")), unlock_at);
        Ok(unlock_at)
    }

    /// The current key (ML-DSA, plus the passkey when Hybrid) stops a recovery.
    pub fn cancel_recovery(env: Env) -> Result<(), AccError> {
        env.current_contract_address().require_auth();
        let s = env.storage().instance();
        if !s.has(&DataKey::PendingRecovery) {
            return Err(AccError::NoPendingRecovery);
        }
        s.remove(&DataKey::PendingRecovery);
        env.events().publish((symbol_short!("recovery"), symbol_short!("cancel")), ());
        Ok(())
    }

    /// After the timelock, installs the new key and drops the passkey (Quantum
    /// mode). Anyone may call it; the outcome was fixed by `begin_recovery`.
    pub fn finish_recovery(env: Env) -> Result<(), AccError> {
        let s = env.storage().instance();
        let p: PendingRecovery = s.get(&DataKey::PendingRecovery).ok_or(AccError::NoPendingRecovery)?;
        if env.ledger().timestamp() < p.unlock_at {
            return Err(AccError::RecoveryLocked);
        }
        s.set(&DataKey::PqKey, &p.new_key);
        s.remove(&DataKey::Passkey);
        s.remove(&DataKey::PendingRecovery);
        env.events().publish((symbol_short!("recovery"), symbol_short!("finish")), p.nonce);
        Ok(())
    }

    /// Emergency lock: the guardian can freeze, but cannot spend or unfreeze.
    pub fn freeze(env: Env) {
        let g: Address = env.storage().instance().get(&DataKey::Guardian).unwrap();
        g.require_auth();
        env.storage().instance().set(&DataKey::Frozen, &true);
        env.events().publish((symbol_short!("freeze"),), true);
    }

    pub fn unfreeze(env: Env) {
        env.current_contract_address().require_auth();
        env.storage().instance().set(&DataKey::Frozen, &false);
        env.events().publish((symbol_short!("freeze"),), false);
    }

    // ---- approval manager ----

    pub fn get_request(env: Env, id: u64) -> Option<PaymentRequest> {
        env.storage().persistent().get(&DataKey::Request(id))
    }

    /// Id the next request will get; existing ids are 1..next_request_id.
    /// USD value (7 decimals) of a transfer under the active USD limit, and the price timestamp,
    /// exactly as `__check_auth` computes it. Read-only, for previews.
    pub fn quote_usd(env: Env, token: Address, amount: i128) -> Result<(i128, u64), AccError> {
        let policy = Self::policy(env.clone());
        let limit = policy.usd_limit.get(0).ok_or(AccError::PriceUnavailable)?;
        let (usd, ts) = usd_value(&env, &limit, &token, amount)?;
        Ok((usd.unwrap_or(i128::MAX), ts))
    }

    pub fn next_request_id(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::NextRequest).unwrap_or(1)
    }

    /// Owner (ML-DSA) opens a request for a payment that needs approval.
    pub fn request_payment(env: Env, token: Address, to: Address, amount: i128, expires_at: u64) -> Result<u64, AccError> {
        let me = env.current_contract_address();
        me.require_auth();
        if Self::is_frozen(env.clone()) {
            return Err(AccError::Frozen);
        }
        let policy = Self::policy(env.clone());
        if policy.approval_threshold == 0 {
            return Err(AccError::ApprovalsNotConfigured);
        }
        let now = env.ledger().timestamp();
        if expires_at <= now || expires_at > now + MAX_REQUEST_TTL_SECS {
            return Err(AccError::BadArguments);
        }
        check_payment(&env, &policy, &token, &to, amount)?;

        let id = Self::next_request_id(env.clone());
        env.storage().instance().set(&DataKey::NextRequest, &(id + 1));
        let intent_hash = intent_hash(&env, &me, id, &token, &to, amount, policy.version, expires_at);
        let req = PaymentRequest {
            id,
            token,
            to,
            amount,
            policy_version: policy.version,
            created_at: now,
            expires_at,
            intent_hash,
            approvals: Vec::new(&env),
            status: RequestStatus::Pending,
        };
        store_request(&env, &req);
        env.events().publish((symbol_short!("req_new"), id), req.intent_hash.clone());
        Ok(id)
    }

    /// An approver from the active policy approves the exact intent.
    pub fn approve(env: Env, id: u64, approver: Address, intent_hash: BytesN<32>) -> Result<u32, AccError> {
        approver.require_auth();
        let policy = Self::policy(env.clone());
        let mut req = open_request(&env, id, &policy)?;
        if req.intent_hash != intent_hash {
            return Err(AccError::IntentMismatch);
        }
        if !policy.approvers.contains(&approver) {
            return Err(AccError::NotApprover);
        }
        if req.approvals.contains(&approver) {
            return Err(AccError::DuplicateApproval);
        }
        req.approvals.push_back(approver.clone());
        store_request(&env, &req);
        env.events().publish((symbol_short!("req_appr"), id), approver);
        Ok(req.approvals.len())
    }

    /// Any approver can reject; the request is closed.
    pub fn reject(env: Env, id: u64, approver: Address) -> Result<(), AccError> {
        approver.require_auth();
        let policy = Self::policy(env.clone());
        let mut req = open_request(&env, id, &policy)?;
        if !policy.approvers.contains(&approver) {
            return Err(AccError::NotApprover);
        }
        req.status = RequestStatus::Rejected;
        store_request(&env, &req);
        env.events().publish((symbol_short!("req_rej"), id), approver);
        Ok(())
    }

    /// Owner (ML-DSA) withdraws a pending request.
    pub fn cancel_request(env: Env, id: u64) -> Result<(), AccError> {
        env.current_contract_address().require_auth();
        let mut req: PaymentRequest = env.storage().persistent().get(&DataKey::Request(id)).ok_or(AccError::RequestNotFound)?;
        if req.status != RequestStatus::Pending {
            return Err(AccError::RequestClosed);
        }
        req.status = RequestStatus::Cancelled;
        store_request(&env, &req);
        env.events().publish((symbol_short!("req_cncl"), id), ());
        Ok(())
    }

    /// Owner (ML-DSA) executes an approved request. All conditions are re-evaluated now.
    pub fn execute(env: Env, id: u64) -> Result<(), AccError> {
        let me = env.current_contract_address();
        me.require_auth();
        if Self::is_frozen(env.clone()) {
            return Err(AccError::Frozen);
        }
        let policy = Self::policy(env.clone());
        let mut req = open_request(&env, id, &policy)?;
        if policy.approval_threshold == 0 {
            return Err(AccError::ApprovalsNotConfigured);
        }
        // Count only approvers that are still in the active policy.
        let mut valid = 0u32;
        for a in req.approvals.iter() {
            if policy.approvers.contains(&a) {
                valid += 1;
            }
        }
        if valid < policy.approval_threshold {
            return Err(AccError::NotEnoughApprovals);
        }
        check_payment(&env, &policy, &req.token, &req.to, req.amount)?;
        add_daily_spend(&env, &policy, &req.token, req.amount)?;

        // Mark executed before the external call: no double execution.
        req.status = RequestStatus::Executed;
        store_request(&env, &req);
        // The account is the direct invoker, so `from.require_auth()` in the token is satisfied.
        TokenClient::new(&env, &req.token).transfer(&me, &req.to, &req.amount);
        env.events().publish((symbol_short!("req_exec"), id), req.amount);
        Ok(())
    }
}

#[contractimpl]
impl CustomAccountInterface for ProtectedAccount {
    type Signature = AegisSignature;
    type Error = AccError;

    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: AegisSignature,
        auth_contexts: Vec<Context>,
    ) -> Result<(), AccError> {
        let me = env.current_contract_address();

        // 1. Post-quantum authorization (traps on any failure).
        let pk: BytesN<1952> = env.storage().instance().get(&DataKey::PqKey).unwrap();
        let msg = auth_message(&env, &me, &signature_payload.to_bytes());
        env.crypto().ml_dsa_65_verify(
            &pk,
            &msg,
            &signature.ml_dsa,
            &Bytes::from_slice(&env, ML_DSA_CONTEXT),
        );

        // 1b. Hybrid: passkey assertion over the same payload (traps on a bad signature).
        let passkey: Option<Passkey> = env.storage().instance().get(&DataKey::Passkey);
        if let Some(pk) = passkey {
            if signature.passkey.len() != 1 {
                return Err(AccError::PasskeyRequired);
            }
            let wa = signature.passkey.get(0).unwrap();
            verify_webauthn(&env, &pk, &wa, &signature_payload.to_bytes())?;
        }

        // 2. Policy: a valid signature is necessary but not sufficient.
        let frozen = Self::is_frozen(env.clone());
        for ctx in auth_contexts.iter() {
            match ctx {
                Context::Contract(c) if c.contract == me => {
                    // Self-administration; already ML-DSA authorized above.
                }
                Context::Contract(c) => {
                    if frozen {
                        return Err(AccError::Frozen);
                    }
                    check_transfer(&env, &me, &c)?;
                }
                _ => return Err(AccError::OperationNotAllowed),
            }
        }
        Ok(())
    }
}

fn arg<T: TryFromVal<Env, Val>>(env: &Env, c: &ContractContext, i: u32) -> Result<T, AccError> {
    let v = c.args.get(i).ok_or(AccError::BadArguments)?;
    T::try_from_val(env, &v).map_err(|_| AccError::BadArguments)
}

fn check_transfer(env: &Env, me: &Address, c: &ContractContext) -> Result<(), AccError> {
    if c.fn_name != Symbol::new(env, "transfer") {
        return Err(AccError::OperationNotAllowed);
    }
    let policy: Policy = env.storage().instance().get(&DataKey::Policy).unwrap();
    let from: Address = arg(env, c, 0)?;
    let to: Address = arg(env, c, 1)?;
    let amount: i128 = arg(env, c, 2)?;
    if !policy.allowed_tokens.contains(&c.contract) {
        return Err(AccError::TokenNotAllowed);
    }
    if from != *me {
        return Err(AccError::BadArguments);
    }
    check_payment(env, &policy, &c.contract, &to, amount)?;
    if amount > policy.max_per_tx {
        return Err(AccError::ApprovalRequired);
    }
    if let Some(limit) = policy.usd_limit.get(0) {
        let (usd, _) = usd_value(env, &limit, &c.contract, amount)?;
        if usd.map_or(true, |v| v > limit.max_per_tx_usd) {
            return Err(AccError::ApprovalRequired);
        }
    }
    // Daily cumulative limit, recorded atomically with the authorization.
    add_daily_spend(env, &policy, &c.contract, amount)
}

/// Token allow-list, amount and registry checks shared by direct transfers and approved requests.
fn check_payment(env: &Env, policy: &Policy, token: &Address, to: &Address, amount: i128) -> Result<(), AccError> {
    if !policy.allowed_tokens.contains(token) {
        return Err(AccError::TokenNotAllowed);
    }
    if amount <= 0 {
        return Err(AccError::InvalidAmount);
    }
    // Registry: live HIGH/CRITICAL attestation blocks the recipient.
    let reg: Address = env.storage().instance().get(&DataKey::Registry).unwrap();
    if let Some(a) = RegistryClient::new(env, &reg).get(to) {
        let live = !a.revoked && a.expires_at > env.ledger().timestamp();
        if live && a.classification >= Classification::High {
            return Err(AccError::RecipientBlocked);
        }
    }
    Ok(())
}

fn add_daily_spend(env: &Env, policy: &Policy, token: &Address, amount: i128) -> Result<(), AccError> {
    let day = env.ledger().timestamp() / 86_400;
    let key = DataKey::Spent(token.clone(), day);
    let spent: i128 = env.storage().temporary().get(&key).unwrap_or(0);
    let new_total = spent.checked_add(amount).ok_or(AccError::InvalidAmount)?;
    if new_total > policy.daily_limit {
        return Err(AccError::DailyLimitExceeded);
    }
    env.storage().temporary().set(&key, &new_total);
    env.storage().temporary().extend_ttl(&key, 17_280, 34_560);
    Ok(())
}

fn validate_policy(env: &Env, p: &Policy) -> Result<(), AccError> {
    if p.max_per_tx < 0 || p.daily_limit < 0 {
        return Err(AccError::InvalidPolicy);
    }
    let n = p.approvers.len();
    if n > MAX_APPROVERS || p.approval_threshold > n {
        return Err(AccError::InvalidPolicy);
    }
    let me = env.current_contract_address();
    for (i, a) in p.approvers.iter().enumerate() {
        if a == me || p.approvers.first_index_of(&a) != Some(i as u32) {
            return Err(AccError::InvalidPolicy);
        }
    }
    if p.usd_limit.len() > 1 {
        return Err(AccError::InvalidPolicy);
    }
    if let Some(l) = p.usd_limit.get(0) {
        validate_usd_limit(env, &l)?;
    }
    Ok(())
}

/// USD value (7 decimals) of `amount` of `token` at the feed's latest price,
/// and the price timestamp. `None` value: too large to represent (treated as
/// above any limit). Fails closed on a missing mapping, price or freshness.
fn usd_value(env: &Env, limit: &UsdLimit, token: &Address, amount: i128) -> Result<(Option<i128>, u64), AccError> {
    let asset = limit.assets.iter().find(|a| a.token == *token).ok_or(AccError::PriceUnavailable)?;
    let feed = PriceFeedClient::new(env, &limit.oracle);
    let pd = feed.lastprice(&asset.feed_asset).ok_or(AccError::PriceUnavailable)?;
    if pd.price <= 0 {
        return Err(AccError::PriceUnavailable);
    }
    let now = env.ledger().timestamp();
    if pd.timestamp.saturating_add(limit.max_price_age) < now {
        return Err(AccError::PriceStale);
    }
    let feed_decimals = feed.decimals();
    // usd7 = amount * price * 10^7 / 10^(token_decimals + feed_decimals)
    let num = amount.checked_mul(pd.price).and_then(|v| v.checked_mul(10i128.pow(USD_DECIMALS)));
    let den = 10i128.checked_pow(asset.token_decimals + feed_decimals);
    let usd = match (num, den) {
        (Some(n), Some(d)) => Some(n / d),
        _ => None,
    };
    Ok((usd, pd.timestamp))
}

fn validate_usd_limit(env: &Env, l: &UsdLimit) -> Result<(), AccError> {
    if l.oracle == env.current_contract_address()
        || l.max_per_tx_usd <= 0
        || l.max_price_age == 0
        || l.max_price_age > MAX_PRICE_AGE_LIMIT
        || l.assets.is_empty()
        || l.assets.len() > MAX_USD_ASSETS
    {
        return Err(AccError::InvalidPolicy);
    }
    for (i, a) in l.assets.iter().enumerate() {
        if a.token_decimals > 18 {
            return Err(AccError::InvalidPolicy);
        }
        if l.assets.iter().position(|b| b.token == a.token) != Some(i) {
            return Err(AccError::InvalidPolicy);
        }
    }
    Ok(())
}

fn validate_recovery(r: &RecoveryConfig, pq_key: &BytesN<1952>) -> Result<(), AccError> {
    // The backup must be a different key, or losing one loses both.
    if r.key == *pq_key || r.delay < MIN_RECOVERY_DELAY || r.delay > MAX_RECOVERY_DELAY {
        return Err(AccError::InvalidRecovery);
    }
    Ok(())
}

fn validate_passkey(pk: &Passkey) -> Result<(), AccError> {
    // Uncompressed SEC-1 point; the host rejects points not on the curve at verification.
    if pk.public_key.get(0) != Some(0x04) || pk.credential_id.is_empty() || pk.credential_id.len() > 1023 {
        return Err(AccError::PasskeyInvalid);
    }
    Ok(())
}

const B64URL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/// base64url without padding of 32 bytes (43 characters).
fn b64url_32(input: &[u8; 32]) -> [u8; 43] {
    let mut out = [0u8; 43];
    let mut o = 0;
    let mut i = 0;
    while i + 3 <= 30 {
        let n = ((input[i] as u32) << 16) | ((input[i + 1] as u32) << 8) | input[i + 2] as u32;
        for k in 0..4 {
            out[o + k] = B64URL[((n >> (18 - 6 * k)) & 63) as usize];
        }
        o += 4;
        i += 3;
    }
    // 2 bytes remain -> 3 characters.
    let n = ((input[30] as u32) << 16) | ((input[31] as u32) << 8);
    out[o] = B64URL[((n >> 18) & 63) as usize];
    out[o + 1] = B64URL[((n >> 12) & 63) as usize];
    out[o + 2] = B64URL[((n >> 6) & 63) as usize];
    out
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.len() > hay.len() {
        return None;
    }
    (0..=hay.len() - needle.len()).find(|&i| &hay[i..i + needle.len()] == needle)
}

const MAX_CLIENT_DATA: usize = 1024;

/// WebAuthn assertion check: type, challenge == payload, rpIdHash, UP and UV
/// flags, then P-256 over sha256(authenticatorData || sha256(clientDataJSON)).
fn verify_webauthn(env: &Env, pk: &Passkey, wa: &WebAuthnSig, payload: &BytesN<32>) -> Result<(), AccError> {
    let cd_len = wa.client_data_json.len() as usize;
    if cd_len > MAX_CLIENT_DATA || wa.authenticator_data.len() < 37 {
        return Err(AccError::PasskeyInvalid);
    }
    let mut cd = [0u8; MAX_CLIENT_DATA];
    wa.client_data_json.copy_into_slice(&mut cd[..cd_len]);
    let cd = &cd[..cd_len];
    if find(cd, b"\"type\":\"webauthn.get\"").is_none() {
        return Err(AccError::PasskeyInvalid);
    }
    let key = b"\"challenge\":\"";
    let at = find(cd, key).ok_or(AccError::PasskeyInvalid)? + key.len();
    let expected = b64url_32(&payload.to_array());
    if cd.len() < at + 44 || cd[at..at + 43] != expected || cd[at + 43] != b'"' {
        return Err(AccError::PasskeyInvalid);
    }
    let rp_hash = wa.authenticator_data.slice(0..32);
    if rp_hash != Bytes::from(pk.rp_id_hash.clone()) {
        return Err(AccError::PasskeyInvalid);
    }
    let flags = wa.authenticator_data.get(32).unwrap_or(0);
    if flags & 0x01 == 0 || flags & 0x04 == 0 {
        return Err(AccError::PasskeyInvalid);
    }
    let mut signed = wa.authenticator_data.clone();
    signed.append(&Bytes::from(env.crypto().sha256(&wa.client_data_json).to_bytes()));
    let digest = env.crypto().sha256(&signed);
    env.crypto().secp256r1_verify(&pk.public_key, &digest, &wa.signature);
    Ok(())
}

/// A pending, unexpired request created under the active policy version.
fn open_request(env: &Env, id: u64, policy: &Policy) -> Result<PaymentRequest, AccError> {
    let req: PaymentRequest = env.storage().persistent().get(&DataKey::Request(id)).ok_or(AccError::RequestNotFound)?;
    if req.status != RequestStatus::Pending {
        return Err(AccError::RequestClosed);
    }
    if env.ledger().timestamp() >= req.expires_at {
        return Err(AccError::RequestExpired);
    }
    if req.policy_version != policy.version {
        return Err(AccError::PolicyChanged);
    }
    Ok(req)
}

fn store_request(env: &Env, req: &PaymentRequest) {
    let key = DataKey::Request(req.id);
    env.storage().persistent().set(&key, req);
    // ~5 s ledgers: keep the record well past its 7-day maximum window.
    env.storage().persistent().extend_ttl(&key, 120_960, 241_920);
}

#[allow(clippy::too_many_arguments)]
pub fn intent_hash(env: &Env, account: &Address, id: u64, token: &Address, to: &Address, amount: i128, policy_version: u32, expires_at: u64) -> BytesN<32> {
    let mut b = Bytes::from_slice(env, INTENT_DOMAIN);
    b.append(&(account.clone(), id, token.clone(), to.clone(), amount, policy_version, expires_at).to_xdr(env));
    env.crypto().sha256(&b).into()
}

#[cfg(test)]
mod test;
