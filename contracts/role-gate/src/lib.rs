#![no_std]
//! AegisQ role gate: a private approver for a protected account.
//!
//! The gate holds the Merkle root of an approver group (Poseidon tree of member
//! commitments, depth 8). A member proves with Groth16 (BN254) that they hold a
//! credential in that tree, bound to one payment intent, without revealing which
//! member they are. The gate verifies the proof with the native BN254 host
//! functions, burns the proof's nullifier, and then calls the protected
//! account's `approve(request_id, gate, intent_hash)` as itself once `threshold`
//! distinct members have proved for the same intent (k-of-N, anonymously). The
//! account lists the gate's address as one approver in its policy; the
//! account's own rules (open request, matching intent hash, listed approver,
//! one approval per approver) still apply.
//!
//! * Public signals: `[nullifier, root, ext]`, with
//!   `ext = sha256("AEGISQ-ROLE-V1" || intent_hash)` and its top 3 bits cleared
//!   (so `ext < 2^253 < r`). Binding to the intent hash binds the proof to the
//!   account, request id, token, recipient, amount, policy version and expiry.
//! * `nullifier = Poseidon(secret, ext)`: one approval per member per intent,
//!   unlinkable across intents. It must be canonical (< r).
//! * Membership is immutable: a new group means a new gate, which the account
//!   owner swaps in with an ML-DSA-signed `set_policy`. No admin entry points.
//! * Anyone may submit a proof (the proof is the authorization). The submitting
//!   transaction's source account is public, so use an unlinked fee payer for
//!   privacy.
//!
//! The verification key is compiled in (src/vk.rs), so the gate's wasm hash pins
//! the circuit and the trusted setup.

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, symbol_short,
    crypto::bn254::{Bn254Fr, Bn254G1Affine, Bn254G2Affine},
    Address, Bytes, BytesN, Env, Vec, U256,
};

mod vk;

pub const EXT_DOMAIN: &[u8] = b"AEGISQ-ROLE-V1";
pub const TREE_DEPTH: u32 = 8;

/// BN254 scalar field order r (big-endian).
const FR_MODULUS_BE: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d, 0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70,
    0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00, 0x00, 0x01,
];
/// BN254 base field modulus p (big-endian), for negating G1 points.
const FP_MODULUS_BE: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d, 0x97, 0x81, 0x6a, 0x91, 0x68, 0x71, 0xca,
    0x8d, 0x3c, 0x20, 0x8c, 0x16, 0xd8, 0x7c, 0xfd, 0x47,
];

const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND: u32 = 1_000_000;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum GateError {
    /// A field element (root or nullifier) is not canonical (>= r).
    NotFieldElement = 1,
    /// This member already approved this intent.
    NullifierUsed = 2,
    /// The Groth16 proof does not verify for these public signals.
    InvalidProof = 3,
    /// The threshold must be between 1 and the tree capacity.
    BadThreshold = 4,
    /// The gate already approved this intent on the account.
    AlreadyApproved = 5,
}

/// Groth16 proof in Soroban's BN254 encoding (Ethereum-compatible).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Proof {
    pub a: BytesN<64>,
    pub b: BytesN<128>,
    pub c: BytesN<64>,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Account,
    Root,
    Threshold,
    Nullifier(BytesN<32>),
    /// Distinct member approvals collected for an intent hash.
    Count(BytesN<32>),
}

/// The protected account's approval entry point.
#[contractclient(name = "AccountClient")]
pub trait ApprovalTarget {
    fn approve(env: Env, id: u64, approver: Address, intent_hash: BytesN<32>) -> u32;
}

#[contract]
pub struct RoleGate;

#[contractimpl]
impl RoleGate {
    /// `account`: the protected account this gate approves for. `root`: the group's Merkle root.
    /// `threshold`: distinct members who must prove before the gate approves.
    pub fn __constructor(env: Env, account: Address, root: BytesN<32>, threshold: u32) -> Result<(), GateError> {
        if !is_canonical(&root) {
            return Err(GateError::NotFieldElement);
        }
        if threshold == 0 || threshold > (1u32 << TREE_DEPTH) {
            return Err(GateError::BadThreshold);
        }
        env.storage().instance().set(&DataKey::Account, &account);
        env.storage().instance().set(&DataKey::Root, &root);
        env.storage().instance().set(&DataKey::Threshold, &threshold);
        Ok(())
    }

    pub fn threshold(env: Env) -> u32 {
        env.storage().instance().get(&DataKey::Threshold).unwrap()
    }

    /// Distinct member approvals collected so far for `intent_hash`.
    pub fn count(env: Env, intent_hash: BytesN<32>) -> u32 {
        env.storage().persistent().get(&DataKey::Count(intent_hash)).unwrap_or(0)
    }

    pub fn account(env: Env) -> Address {
        env.storage().instance().get(&DataKey::Account).unwrap()
    }

    pub fn root(env: Env) -> BytesN<32> {
        env.storage().instance().get(&DataKey::Root).unwrap()
    }

    pub fn tree_depth() -> u32 {
        TREE_DEPTH
    }

    /// The `ext` public signal a proof for this intent must use.
    pub fn ext_for(env: Env, intent_hash: BytesN<32>) -> BytesN<32> {
        ext_for(&env, &intent_hash)
    }

    pub fn is_used(env: Env, nullifier: BytesN<32>) -> bool {
        env.storage().persistent().has(&DataKey::Nullifier(nullifier))
    }

    /// Verifies one member's proof for `intent_hash` and counts it. When the count
    /// reaches the threshold, records the gate's approval of request `request_id`
    /// on the protected account. Returns the member count for this intent.
    pub fn approve_private(env: Env, request_id: u64, intent_hash: BytesN<32>, nullifier: BytesN<32>, proof: Proof) -> Result<u32, GateError> {
        if !is_canonical(&nullifier) {
            return Err(GateError::NotFieldElement);
        }
        let key = DataKey::Nullifier(nullifier.clone());
        if env.storage().persistent().has(&key) {
            return Err(GateError::NullifierUsed);
        }
        let threshold = Self::threshold(env.clone());
        let count_key = DataKey::Count(intent_hash.clone());
        let count: u32 = env.storage().persistent().get(&count_key).unwrap_or(0);
        if count >= threshold {
            return Err(GateError::AlreadyApproved);
        }
        let root = Self::root(env.clone());
        let ext = ext_for(&env, &intent_hash);
        if !verify_groth16(&env, &proof, &[nullifier.clone(), root, ext]) {
            return Err(GateError::InvalidProof);
        }
        env.storage().persistent().set(&key, &true);
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
        let count = count + 1;
        env.storage().persistent().set(&count_key, &count);
        env.storage().persistent().extend_ttl(&count_key, TTL_THRESHOLD, TTL_EXTEND);
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        #[allow(deprecated)]
        env.events().publish((symbol_short!("zk_appr"), request_id), (nullifier, count, threshold));
        if count == threshold {
            let account = Self::account(env.clone());
            AccountClient::new(&env, &account).approve(&request_id, &env.current_contract_address(), &intent_hash);
        }
        Ok(count)
    }
}

fn is_canonical(x: &BytesN<32>) -> bool {
    x.to_array() < FR_MODULUS_BE
}

pub fn ext_for(env: &Env, intent_hash: &BytesN<32>) -> BytesN<32> {
    let mut b = Bytes::from_slice(env, EXT_DOMAIN);
    b.append(&Bytes::from(intent_hash.clone()));
    let mut h = env.crypto().sha256(&b).to_array();
    h[0] &= 0x1f;
    BytesN::from_array(env, &h)
}

fn g1(env: &Env, bytes: &[u8; 64]) -> Bn254G1Affine {
    Bn254G1Affine::from_bytes(BytesN::from_array(env, bytes))
}

fn g2(env: &Env, bytes: &[u8; 128]) -> Bn254G2Affine {
    Bn254G2Affine::from_bytes(BytesN::from_array(env, bytes))
}

/// -P for a G1 point P = (x, y): (x, p - y); the point at infinity stays as is.
fn neg_g1(env: &Env, p: &BytesN<64>) -> Bn254G1Affine {
    let a = p.to_array();
    if a.iter().all(|b| *b == 0) {
        return Bn254G1Affine::from_bytes(p.clone());
    }
    let mut y = [0u8; 32];
    y.copy_from_slice(&a[32..]);
    let p_mod = U256::from_be_bytes(env, &Bytes::from_array(env, &FP_MODULUS_BE));
    let y_neg = p_mod.sub(&U256::from_be_bytes(env, &Bytes::from_array(env, &y)));
    let mut out = [0u8; 64];
    out[..32].copy_from_slice(&a[..32]);
    let yb = y_neg.to_be_bytes();
    let mut i = 0u32;
    while i < 32 {
        out[32 + i as usize] = yb.get(i).unwrap();
        i += 1;
    }
    Bn254G1Affine::from_bytes(BytesN::from_array(env, &out))
}

/// e(-A, B) · e(α, β) · e(vk_x, γ) · e(C, δ) == 1, with vk_x = IC0 + Σ sᵢ·ICᵢ.
pub fn verify_groth16(env: &Env, proof: &Proof, public: &[BytesN<32>; vk::N_PUBLIC]) -> bool {
    let bn = env.crypto().bn254();
    let mut points: Vec<Bn254G1Affine> = Vec::new(env);
    let mut scalars: Vec<Bn254Fr> = Vec::new(env);
    for (i, s) in public.iter().enumerate() {
        points.push_back(g1(env, &vk::IC[i + 1]));
        scalars.push_back(Bn254Fr::from_bytes(s.clone()));
    }
    let vk_x = bn.g1_add(&g1(env, &vk::IC[0]), &bn.g1_msm(points, scalars));

    let mut lhs: Vec<Bn254G1Affine> = Vec::new(env);
    lhs.push_back(neg_g1(env, &proof.a));
    lhs.push_back(g1(env, &vk::ALPHA_G1));
    lhs.push_back(vk_x);
    lhs.push_back(Bn254G1Affine::from_bytes(proof.c.clone()));
    let mut rhs: Vec<Bn254G2Affine> = Vec::new(env);
    rhs.push_back(Bn254G2Affine::from_bytes(proof.b.clone()));
    rhs.push_back(g2(env, &vk::BETA_G2));
    rhs.push_back(g2(env, &vk::GAMMA_G2));
    rhs.push_back(g2(env, &vk::DELTA_G2));
    bn.pairing_check(lhs, rhs)
}

#[cfg(test)]
mod test;
