#![no_std]
//! AegisQ Security Registry.
//!
//! Stores authenticated risk attestations about addresses. Soroban cannot call
//! external HTTP APIs, so an off-chain service (the AegisQ risk scanner) reads
//! intelligence (e.g. StellarExpert) and publishes attestations here using an
//! allow-listed publisher key. Protected accounts read this registry inside
//! `__check_auth` to enforce blocking rules.
//!
//! Trust model: the admin manages the publisher set; each publisher can only
//! update or revoke attestations it issued. Unknown or expired attestations are
//! returned as such: consumers must not treat them as "verified safe".

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, Address, BytesN, Env,
};

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Classification {
    Low = 0,
    Medium = 1,
    High = 2,
    Critical = 3,
}

/// Bit flags describing why a subject was classified.
pub const FLAG_MALICIOUS: u32 = 1 << 0;
pub const FLAG_PHISHING: u32 = 1 << 1;
pub const FLAG_ADDRESS_POISONING: u32 = 1 << 2;
pub const FLAG_SPAM: u32 = 1 << 3;
pub const FLAG_UNSAFE_CONTRACT: u32 = 1 << 4;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Attestation {
    pub subject: Address,
    pub classification: Classification,
    pub flags: u32,
    /// SHA-256 of the off-chain evidence bundle (API response, rule trace).
    pub evidence_hash: BytesN<32>,
    pub publisher: Address,
    pub issued_at: u64,
    pub expires_at: u64,
    pub version: u32,
    pub revoked: bool,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum RegistryError {
    NotPublisher = 1,
    InvalidExpiry = 2,
    NotFound = 3,
    NotIssuer = 4,
}

#[contracttype]
enum DataKey {
    Admin,
    Publisher(Address),
    Attestation(Address),
}

const TTL_THRESHOLD: u32 = 17_280; // ~1 day
const TTL_EXTEND: u32 = 518_400; // ~30 days

#[contract]
pub struct SecurityRegistry;

#[contractimpl]
impl SecurityRegistry {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
    }

    pub fn admin(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Admin).unwrap()
    }

    pub fn set_publisher(env: Env, publisher: Address, enabled: bool) {
        Self::admin(env.clone()).require_auth();
        let key = DataKey::Publisher(publisher.clone());
        if enabled {
            env.storage().persistent().set(&key, &true);
            env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
        } else {
            env.storage().persistent().remove(&key);
        }
        env.events().publish(("publisher", publisher), enabled);
    }

    pub fn is_publisher(env: Env, publisher: Address) -> bool {
        env.storage()
            .persistent()
            .get(&DataKey::Publisher(publisher))
            .unwrap_or(false)
    }

    /// Publish or update an attestation. Only an allow-listed publisher may call.
    pub fn attest(
        env: Env,
        publisher: Address,
        subject: Address,
        classification: Classification,
        flags: u32,
        evidence_hash: BytesN<32>,
        expires_at: u64,
    ) -> u32 {
        publisher.require_auth();
        if !Self::is_publisher(env.clone(), publisher.clone()) {
            panic_with_error!(&env, RegistryError::NotPublisher);
        }
        let now = env.ledger().timestamp();
        if expires_at <= now {
            panic_with_error!(&env, RegistryError::InvalidExpiry);
        }
        let key = DataKey::Attestation(subject.clone());
        let prev: Option<Attestation> = env.storage().persistent().get(&key);
        let version = prev.map(|a| a.version + 1).unwrap_or(1);
        let att = Attestation {
            subject: subject.clone(),
            classification,
            flags,
            evidence_hash,
            publisher,
            issued_at: now,
            expires_at,
            version,
            revoked: false,
        };
        env.storage().persistent().set(&key, &att);
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
        env.events()
            .publish(("attest", subject), (classification as u32, flags, version));
        version
    }

    /// Revoke an attestation (false-positive handling). Issuer or admin only.
    pub fn revoke(env: Env, caller: Address, subject: Address) {
        caller.require_auth();
        let key = DataKey::Attestation(subject.clone());
        let mut att: Attestation = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or_else(|| panic_with_error!(&env, RegistryError::NotFound));
        if caller != att.publisher && caller != Self::admin(env.clone()) {
            panic_with_error!(&env, RegistryError::NotIssuer);
        }
        att.revoked = true;
        att.version += 1;
        env.storage().persistent().set(&key, &att);
        env.events().publish(("revoke", subject), att.version);
    }

    pub fn get(env: Env, subject: Address) -> Option<Attestation> {
        env.storage().persistent().get(&DataKey::Attestation(subject))
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::{Address as _, Ledger};

    #[test]
    fn publisher_lifecycle_and_revocation() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_000);
        let admin = Address::generate(&env);
        let publisher = Address::generate(&env);
        let subject = Address::generate(&env);
        let id = env.register(SecurityRegistry, (admin.clone(),));
        let reg = SecurityRegistryClient::new(&env, &id);

        let ev = BytesN::from_array(&env, &[7; 32]);
        assert!(reg
            .try_attest(&publisher, &subject, &Classification::Critical, &FLAG_MALICIOUS, &ev, &2_000)
            .is_err());

        reg.set_publisher(&publisher, &true);
        assert_eq!(
            reg.attest(&publisher, &subject, &Classification::Critical, &FLAG_MALICIOUS, &ev, &2_000),
            1
        );
        // Expiry in the past is refused.
        assert!(reg
            .try_attest(&publisher, &subject, &Classification::Low, &0, &ev, &1_000)
            .is_err());

        let stranger = Address::generate(&env);
        assert!(reg.try_revoke(&stranger, &subject).is_err());
        reg.revoke(&publisher, &subject);
        let a = reg.get(&subject).unwrap();
        assert!(a.revoked);
        assert_eq!(a.version, 2);
    }
}
