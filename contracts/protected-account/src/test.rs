extern crate std;

use super::*;
use aegisq_security_registry::{
    Classification as RegClass, SecurityRegistry, SecurityRegistryClient, FLAG_MALICIOUS,
};
use ml_dsa::{Keypair, MlDsa65, SigningKey};
use soroban_sdk::{
    auth::{Context, ContractContext},
    testutils::{Address as _, Ledger},
    vec, Address, BytesN, Env, IntoVal, Symbol,
};

struct Fx {
    env: Env,
    account: Address,
    client: ProtectedAccountClient<'static>,
    registry: SecurityRegistryClient<'static>,
    publisher: Address,
    guardian: Address,
    token: Address,
    sk: SigningKey<MlDsa65>,
}

fn keypair(seed: u8) -> SigningKey<MlDsa65> {
    SigningKey::<MlDsa65>::from_seed(&[seed; 32].into())
}

fn pk_bytes(env: &Env, sk: &SigningKey<MlDsa65>) -> BytesN<1952> {
    let enc = sk.verifying_key().encode();
    BytesN::from_array(env, &enc.as_slice().try_into().unwrap())
}

fn setup() -> Fx {
    let env = Env::default();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(1_700_000_000);

    let admin = Address::generate(&env);
    let publisher = Address::generate(&env);
    let guardian = Address::generate(&env);
    let reg_id = env.register(SecurityRegistry, (admin.clone(),));
    let registry = SecurityRegistryClient::new(&env, &reg_id);
    env.mock_all_auths();
    registry.set_publisher(&publisher, &true);

    let token = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let sk = keypair(1);
    let policy = Policy {
        version: 1,
        allowed_tokens: vec![&env, token.clone()],
        max_per_tx: 1_000,
        daily_limit: 1_500,
    };
    let account = env.register(
        ProtectedAccount,
        (pk_bytes(&env, &sk), reg_id.clone(), guardian.clone(), policy),
    );
    let client = ProtectedAccountClient::new(&env, &account);
    Fx { env, account, client, registry, publisher, guardian, token, sk }
}

fn sign(fx: &Fx, sk: &SigningKey<MlDsa65>, payload: &BytesN<32>) -> AegisSignature {
    let msg = auth_message(&fx.env, &fx.account, payload);
    let mut buf = std::vec![0u8; msg.len() as usize];
    msg.copy_into_slice(&mut buf);
    let sig = sk
        .expanded_key()
        .sign_deterministic(&buf, ML_DSA_CONTEXT)
        .unwrap()
        .encode();
    AegisSignature { ml_dsa: BytesN::from_array(&fx.env, &sig.as_slice().try_into().unwrap()) }
}

fn transfer_ctx(fx: &Fx, token: &Address, from: &Address, to: &Address, amount: i128) -> Vec<Context> {
    vec![
        &fx.env,
        Context::Contract(ContractContext {
            contract: token.clone(),
            fn_name: Symbol::new(&fx.env, "transfer"),
            args: (from.clone(), to.clone(), amount).into_val(&fx.env),
        }),
    ]
}

fn check(fx: &Fx, payload: &BytesN<32>, sig: &AegisSignature, ctx: &Vec<Context>) -> Result<(), Option<AccError>> {
    fx.env
        .try_invoke_contract_check_auth::<AccError>(&fx.account, payload, sig.into_val(&fx.env), ctx)
        .map_err(|e| e.ok())
}

fn payload(fx: &Fx, b: u8) -> BytesN<32> {
    BytesN::from_array(&fx.env, &[b; 32])
}

#[test]
fn demo_a_valid_quantum_transfer_authorized() {
    let fx = setup();
    let to = Address::generate(&fx.env);
    let p = payload(&fx, 1);
    let sig = sign(&fx, &fx.sk, &p);
    assert_eq!(check(&fx, &p, &sig, &transfer_ctx(&fx, &fx.token, &fx.account, &to, 500)), Ok(()));
    assert_eq!(fx.client.spent_today(&fx.token), 500);
}

#[test]
fn demo_b_valid_signature_malicious_recipient_blocked() {
    let fx = setup();
    let bad = Address::generate(&fx.env);
    fx.registry.attest(
        &fx.publisher, &bad, &RegClass::Critical, &FLAG_MALICIOUS,
        &BytesN::from_array(&fx.env, &[9; 32]), &(1_700_000_000 + 86_400),
    );
    let p = payload(&fx, 2);
    let sig = sign(&fx, &fx.sk, &p);
    assert_eq!(
        check(&fx, &p, &sig, &transfer_ctx(&fx, &fx.token, &fx.account, &bad, 10)),
        Err(Some(AccError::RecipientBlocked))
    );
}

#[test]
fn expired_or_revoked_attestation_does_not_block() {
    let fx = setup();
    let subj = Address::generate(&fx.env);
    let ev = BytesN::from_array(&fx.env, &[9; 32]);
    fx.registry.attest(&fx.publisher, &subj, &RegClass::High, &FLAG_MALICIOUS, &ev, &(1_700_000_000 + 10));
    let p = payload(&fx, 3);
    let sig = sign(&fx, &fx.sk, &p);
    let ctx = transfer_ctx(&fx, &fx.token, &fx.account, &subj, 10);
    assert_eq!(check(&fx, &p, &sig, &ctx), Err(Some(AccError::RecipientBlocked)));
    fx.env.ledger().set_timestamp(1_700_000_000 + 11);
    assert_eq!(check(&fx, &p, &sig, &ctx), Ok(()));

    let subj2 = Address::generate(&fx.env);
    fx.registry.attest(&fx.publisher, &subj2, &RegClass::Critical, &FLAG_MALICIOUS, &ev, &(1_800_000_000));
    fx.registry.revoke(&fx.publisher, &subj2);
    assert_eq!(check(&fx, &p, &sig, &transfer_ctx(&fx, &fx.token, &fx.account, &subj2, 10)), Ok(()));
}

#[test]
fn invalid_signature_wrong_key_fails() {
    let fx = setup();
    let to = Address::generate(&fx.env);
    let p = payload(&fx, 4);
    let sig = sign(&fx, &keypair(2), &p);
    assert!(check(&fx, &p, &sig, &transfer_ctx(&fx, &fx.token, &fx.account, &to, 10)).is_err());
}

#[test]
fn modified_intent_fails() {
    // Signature over one payload cannot authorize a different payload
    // (payload hash binds recipient/amount/nonce/network).
    let fx = setup();
    let to = Address::generate(&fx.env);
    let sig = sign(&fx, &fx.sk, &payload(&fx, 5));
    assert!(check(&fx, &payload(&fx, 6), &sig, &transfer_ctx(&fx, &fx.token, &fx.account, &to, 10)).is_err());
}

#[test]
fn tampered_signature_fails() {
    let fx = setup();
    let to = Address::generate(&fx.env);
    let p = payload(&fx, 7);
    let mut raw = sign(&fx, &fx.sk, &p).ml_dsa.to_array();
    raw[100] ^= 0x01;
    let sig = AegisSignature { ml_dsa: BytesN::from_array(&fx.env, &raw) };
    assert!(check(&fx, &p, &sig, &transfer_ctx(&fx, &fx.token, &fx.account, &to, 10)).is_err());
}

#[test]
fn per_tx_limit_requires_approval_and_daily_limit_accumulates() {
    let fx = setup();
    let to = Address::generate(&fx.env);
    let p = payload(&fx, 8);
    let sig = sign(&fx, &fx.sk, &p);
    assert_eq!(
        check(&fx, &p, &sig, &transfer_ctx(&fx, &fx.token, &fx.account, &to, 1_001)),
        Err(Some(AccError::ApprovalRequired))
    );
    assert_eq!(check(&fx, &p, &sig, &transfer_ctx(&fx, &fx.token, &fx.account, &to, 1_000)), Ok(()));
    assert_eq!(
        check(&fx, &p, &sig, &transfer_ctx(&fx, &fx.token, &fx.account, &to, 501)),
        Err(Some(AccError::DailyLimitExceeded))
    );
    assert_eq!(check(&fx, &p, &sig, &transfer_ctx(&fx, &fx.token, &fx.account, &to, 500)), Ok(()));
    // Next UTC day resets.
    fx.env.ledger().set_timestamp(1_700_000_000 + 86_400);
    assert_eq!(check(&fx, &p, &sig, &transfer_ctx(&fx, &fx.token, &fx.account, &to, 1_000)), Ok(()));
}

#[test]
fn non_transfer_operations_and_unknown_tokens_refused() {
    let fx = setup();
    let spender = Address::generate(&fx.env);
    let p = payload(&fx, 9);
    let sig = sign(&fx, &fx.sk, &p);
    let approve = vec![
        &fx.env,
        Context::Contract(ContractContext {
            contract: fx.token.clone(),
            fn_name: Symbol::new(&fx.env, "approve"),
            args: (fx.account.clone(), spender.clone(), 10i128, 100u32).into_val(&fx.env),
        }),
    ];
    assert_eq!(check(&fx, &p, &sig, &approve), Err(Some(AccError::OperationNotAllowed)));

    let other_token = Address::generate(&fx.env);
    assert_eq!(
        check(&fx, &p, &sig, &transfer_ctx(&fx, &other_token, &fx.account, &spender, 10)),
        Err(Some(AccError::TokenNotAllowed))
    );
    assert_eq!(
        check(&fx, &p, &sig, &transfer_ctx(&fx, &fx.token, &fx.account, &spender, 0)),
        Err(Some(AccError::InvalidAmount))
    );
}

#[test]
fn guardian_freeze_blocks_spending_but_cannot_unfreeze() {
    let fx = setup();
    fx.client.freeze();
    assert!(fx.client.is_frozen());
    let to = Address::generate(&fx.env);
    let p = payload(&fx, 10);
    let sig = sign(&fx, &fx.sk, &p);
    assert_eq!(
        check(&fx, &p, &sig, &transfer_ctx(&fx, &fx.token, &fx.account, &to, 1)),
        Err(Some(AccError::Frozen))
    );
    // Unfreeze needs the account's own (ML-DSA) auth, not the guardian's.
    fx.env.set_auths(&[]);
    let _ = &fx.guardian;
    assert!(fx.client.try_unfreeze().is_err());
}

#[test]
fn policy_downgrade_by_version_refused() {
    let fx = setup();
    let mut pol = fx.client.policy();
    pol.max_per_tx = 1_000_000;
    assert_eq!(fx.client.try_set_policy(&pol), Err(Ok(AccError::PolicyDowngrade)));
    pol.version = 2;
    fx.client.set_policy(&pol);
    assert_eq!(fx.client.policy().version, 2);
}

#[test]
fn auth_msg_view_matches_helper() {
    let fx = setup();
    let p = payload(&fx, 11);
    assert_eq!(fx.client.auth_msg(&p), auth_message(&fx.env, &fx.account, &p));
}

/// Prints host budget for one native ML-DSA-65 verify vs. full __check_auth.
/// Run: cargo test -p aegisq-protected-account bench_ -- --nocapture
#[test]
fn bench_ml_dsa_verify_cost() {
    let fx = setup();
    let to = Address::generate(&fx.env);
    let p = payload(&fx, 12);
    let sig = sign(&fx, &fx.sk, &p);
    let msg = auth_message(&fx.env, &fx.account, &p);
    let mut budget = fx.env.cost_estimate().budget();

    budget.reset_unlimited();
    fx.env.crypto().ml_dsa_65_verify(
        &fx.client.pq_key(), &msg, &sig.ml_dsa, &Bytes::from_slice(&fx.env, ML_DSA_CONTEXT));
    let (vc, vm) = (budget.cpu_instruction_cost(), budget.memory_bytes_cost());

    budget.reset_unlimited();
    check(&fx, &p, &sig, &transfer_ctx(&fx, &fx.token, &fx.account, &to, 10)).unwrap();
    let (ac, am) = (budget.cpu_instruction_cost(), budget.memory_bytes_cost());
    std::println!("ml_dsa_65_verify: cpu={vc} mem={vm}; full __check_auth: cpu={ac} mem={am}");
}
