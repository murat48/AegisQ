extern crate std;

use super::*;
use soroban_sdk::{contract, contractimpl, testutils::Events as _, Address, BytesN, Env};

#[path = "fixture.rs"]
mod fixture;

/// Stand-in for the protected account's approval manager: needs the approver's
/// own authorization (no mocked auths in these tests) and the stored intent hash.
#[contract]
struct MockAccount;

#[contractimpl]
impl MockAccount {
    pub fn __constructor(env: Env, intent_hash: BytesN<32>) {
        env.storage().instance().set(&0u32, &intent_hash);
        env.storage().instance().set(&1u32, &0u32);
    }
    pub fn approve(env: Env, id: u64, approver: Address, intent_hash: BytesN<32>) -> u32 {
        approver.require_auth();
        let want: BytesN<32> = env.storage().instance().get(&0u32).unwrap();
        assert_eq!(want, intent_hash, "intent mismatch");
        assert_eq!(id, 7);
        let n: u32 = env.storage().instance().get(&1u32).unwrap();
        env.storage().instance().set(&1u32, &(n + 1));
        n + 1
    }
    pub fn count(env: Env) -> u32 {
        env.storage().instance().get(&1u32).unwrap()
    }
}

struct Fx {
    env: Env,
    account: Address,
    gate: Address,
}

fn bytes32(env: &Env, a: [u8; 32]) -> BytesN<32> {
    BytesN::from_array(env, &a)
}

fn proof(env: &Env) -> Proof {
    Proof {
        a: BytesN::from_array(env, &fixture::PROOF_A),
        b: BytesN::from_array(env, &fixture::PROOF_B),
        c: BytesN::from_array(env, &fixture::PROOF_C),
    }
}

fn proof2(env: &Env) -> Proof {
    Proof {
        a: BytesN::from_array(env, &fixture::PROOF_A_2),
        b: BytesN::from_array(env, &fixture::PROOF_B_2),
        c: BytesN::from_array(env, &fixture::PROOF_C_2),
    }
}

fn setup_with(root: [u8; 32], threshold: u32) -> Fx {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    let account = env.register(MockAccount, (bytes32(&env, fixture::INTENT_HASH),));
    let gate = env.register(RoleGate, (account.clone(), bytes32(&env, root), threshold));
    Fx { env, account, gate }
}

fn setup_with_root(root: [u8; 32]) -> Fx {
    setup_with(root, 1)
}

fn setup() -> Fx {
    setup_with_root(fixture::ROOT)
}

#[test]
fn ext_matches_the_circuit_input() {
    let fx = setup();
    let c = RoleGateClient::new(&fx.env, &fx.gate);
    assert_eq!(c.ext_for(&bytes32(&fx.env, fixture::INTENT_HASH)), bytes32(&fx.env, fixture::EXT));
}

#[test]
fn valid_membership_proof_approves_once_as_the_gate() {
    let fx = setup();
    let c = RoleGateClient::new(&fx.env, &fx.gate);
    let n = bytes32(&fx.env, fixture::NULLIFIER);
    assert!(!c.is_used(&n));
    fx.env.cost_estimate().budget().reset_default();
    let count = c.approve_private(&7, &bytes32(&fx.env, fixture::INTENT_HASH), &n, &proof(&fx.env));
    std::println!(
        "approve_private: cpu {} insns, mem {} bytes",
        fx.env.cost_estimate().budget().cpu_instruction_cost(),
        fx.env.cost_estimate().budget().memory_bytes_cost()
    );
    // Gate event zk_appr (nullifier, 1, 1); the mock account's call is nested in the same invocation.
    assert!(!fx.env.events().all().events().is_empty());
    assert_eq!(count, 1);
    assert!(c.is_used(&n));
    assert_eq!(MockAccountClient::new(&fx.env, &fx.account).count(), 1);
}

#[test]
fn the_same_member_cannot_approve_the_same_intent_twice() {
    let fx = setup();
    let c = RoleGateClient::new(&fx.env, &fx.gate);
    let ih = bytes32(&fx.env, fixture::INTENT_HASH);
    let n = bytes32(&fx.env, fixture::NULLIFIER);
    c.approve_private(&7, &ih, &n, &proof(&fx.env));
    assert_eq!(c.try_approve_private(&7, &ih, &n, &proof(&fx.env)), Err(Ok(GateError::NullifierUsed)));
    assert_eq!(MockAccountClient::new(&fx.env, &fx.account).count(), 1);
    // A second member after a 1-of-N gate already approved is refused, not re-sent to the account.
    assert_eq!(
        c.try_approve_private(&7, &ih, &bytes32(&fx.env, fixture::NULLIFIER_2), &proof2(&fx.env)),
        Err(Ok(GateError::AlreadyApproved))
    );
}

#[test]
fn two_of_n_gate_approves_after_two_distinct_members() {
    let fx = setup_with(fixture::ROOT, 2);
    let c = RoleGateClient::new(&fx.env, &fx.gate);
    let acc = MockAccountClient::new(&fx.env, &fx.account);
    let ih = bytes32(&fx.env, fixture::INTENT_HASH);
    let n1 = bytes32(&fx.env, fixture::NULLIFIER);
    let n2 = bytes32(&fx.env, fixture::NULLIFIER_2);
    assert_ne!(n1, n2);
    assert_eq!(c.approve_private(&7, &ih, &n1, &proof(&fx.env)), 1);
    assert_eq!(acc.count(), 0, "one member is not enough for 2-of-N");
    // The same member again does not count twice.
    assert_eq!(c.try_approve_private(&7, &ih, &n1, &proof(&fx.env)), Err(Ok(GateError::NullifierUsed)));
    assert_eq!(c.count(&ih), 1);
    assert_eq!(c.approve_private(&7, &ih, &n2, &proof2(&fx.env)), 2);
    assert_eq!(acc.count(), 1);
}

#[test]
fn threshold_must_be_positive_and_within_capacity() {
    let env = Env::default();
    let account = env.register(MockAccount, (bytes32(&env, fixture::INTENT_HASH),));
    let root = bytes32(&env, fixture::ROOT);
    for t in [0u32, 257] {
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            env.register(RoleGate, (account.clone(), root.clone(), t));
        }));
        assert!(r.is_err(), "threshold {t} accepted");
    }
    let gate = env.register(RoleGate, (account, root, 256u32));
    assert_eq!(RoleGateClient::new(&env, &gate).threshold(), 256);
}

#[test]
fn proof_is_bound_to_intent_nullifier_and_root() {
    let fx = setup();
    let c = RoleGateClient::new(&fx.env, &fx.gate);
    let ih = bytes32(&fx.env, fixture::INTENT_HASH);
    let n = bytes32(&fx.env, fixture::NULLIFIER);

    // Another intent: different ext public signal.
    let mut other = fixture::INTENT_HASH;
    other[31] ^= 1;
    assert_eq!(c.try_approve_private(&7, &bytes32(&fx.env, other), &n, &proof(&fx.env)), Err(Ok(GateError::InvalidProof)));

    // A different nullifier claimed for the same proof.
    let mut n2 = fixture::NULLIFIER;
    n2[31] ^= 1;
    assert_eq!(c.try_approve_private(&7, &ih, &bytes32(&fx.env, n2), &proof(&fx.env)), Err(Ok(GateError::InvalidProof)));

    // Proof points swapped: A and C exchanged.
    let mut p = proof(&fx.env);
    core::mem::swap(&mut p.a, &mut p.c);
    assert_eq!(c.try_approve_private(&7, &ih, &n, &p), Err(Ok(GateError::InvalidProof)));

    assert_eq!(MockAccountClient::new(&fx.env, &fx.account).count(), 0);
    assert!(!c.is_used(&n));

    // Same proof against a gate for another group (different root).
    let mut root = fixture::ROOT;
    root[31] ^= 1;
    let fx2 = setup_with_root(root);
    let c2 = RoleGateClient::new(&fx2.env, &fx2.gate);
    assert_eq!(
        c2.try_approve_private(&7, &bytes32(&fx2.env, fixture::INTENT_HASH), &bytes32(&fx2.env, fixture::NULLIFIER), &proof(&fx2.env)),
        Err(Ok(GateError::InvalidProof))
    );
}

#[test]
fn non_canonical_field_elements_are_refused() {
    let fx = setup();
    let c = RoleGateClient::new(&fx.env, &fx.gate);
    // nullifier + r (an alias of the same field element) must not count as a fresh nullifier.
    let n = U256::from_be_bytes(&fx.env, &Bytes::from_array(&fx.env, &fixture::NULLIFIER));
    let r = U256::from_be_bytes(&fx.env, &Bytes::from_array(&fx.env, &FR_MODULUS_BE));
    let alias = n.add(&r);
    let mut a = [0u8; 32];
    alias.to_be_bytes().copy_into_slice(&mut a);
    assert_eq!(
        c.try_approve_private(&7, &bytes32(&fx.env, fixture::INTENT_HASH), &bytes32(&fx.env, a), &proof(&fx.env)),
        Err(Ok(GateError::NotFieldElement))
    );
}

#[test]
#[should_panic]
fn constructor_refuses_a_non_canonical_root() {
    setup_with_root([0xff; 32]);
}
