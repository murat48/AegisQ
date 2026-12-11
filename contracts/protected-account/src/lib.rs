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
//! The contract has no upgrade entry point. Key rotation and policy changes are
//! self-calls and therefore also require an ML-DSA signature; there is no
//! classical signer to fall back to. The guardian can only freeze.

use soroban_sdk::{
    auth::{Context, ContractContext, CustomAccountInterface},
    contract, contractclient, contracterror, contractimpl, contracttype,
    crypto::Hash,
    symbol_short,
    xdr::ToXdr,
    Address, Bytes, BytesN, Env, Symbol, TryFromVal, Val, Vec,
};

/// ML-DSA context string (FIPS 204 `ctx`): domain separation for AegisQ auth.
pub const ML_DSA_CONTEXT: &[u8] = b"AegisQ/v1/soroban-auth";
/// Prefix of the signed message.
pub const MSG_DOMAIN: &[u8] = b"AEGISQ-AUTH-V1";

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

// ---- Account types ---------------------------------------------------------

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
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AegisSignature {
    pub ml_dsa: BytesN<3309>,
}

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
}

#[contracttype]
enum DataKey {
    PqKey,
    Registry,
    Guardian,
    Frozen,
    Policy,
    Spent(Address, u64),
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

#[contractimpl]
impl ProtectedAccount {
    pub fn __constructor(
        env: Env,
        pq_key: BytesN<1952>,
        registry: Address,
        guardian: Address,
        policy: Policy,
    ) {
        let s = env.storage().instance();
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
        env.storage().instance().set(&DataKey::Policy, &policy);
        env.events().publish((symbol_short!("policy"),), policy.version);
        Ok(())
    }

    pub fn rotate_pq_key(env: Env, new_key: BytesN<1952>) {
        env.current_contract_address().require_auth();
        env.storage().instance().set(&DataKey::PqKey, &new_key);
        env.events().publish((symbol_short!("rotate"),), ());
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
    if !policy.allowed_tokens.contains(&c.contract) {
        return Err(AccError::TokenNotAllowed);
    }
    let from: Address = arg(env, c, 0)?;
    let to: Address = arg(env, c, 1)?;
    let amount: i128 = arg(env, c, 2)?;
    if from != *me {
        return Err(AccError::BadArguments);
    }
    if amount <= 0 {
        return Err(AccError::InvalidAmount);
    }

    // Registry: live HIGH/CRITICAL attestation blocks the recipient.
    let reg: Address = env.storage().instance().get(&DataKey::Registry).unwrap();
    if let Some(a) = RegistryClient::new(env, &reg).get(&to) {
        let live = !a.revoked && a.expires_at > env.ledger().timestamp();
        if live && a.classification >= Classification::High {
            return Err(AccError::RecipientBlocked);
        }
    }

    if amount > policy.max_per_tx {
        return Err(AccError::ApprovalRequired);
    }

    // Daily cumulative limit, recorded atomically with the authorization.
    let day = env.ledger().timestamp() / 86_400;
    let key = DataKey::Spent(c.contract.clone(), day);
    let spent: i128 = env.storage().temporary().get(&key).unwrap_or(0);
    let new_total = spent.checked_add(amount).ok_or(AccError::InvalidAmount)?;
    if new_total > policy.daily_limit {
        return Err(AccError::DailyLimitExceeded);
    }
    env.storage().temporary().set(&key, &new_total);
    env.storage().temporary().extend_ttl(&key, 17_280, 34_560);
    Ok(())
}

#[cfg(test)]
mod test;
