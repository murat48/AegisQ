extern crate std;

use super::*;
use aegisq_security_registry::{
    Classification as RegClass, SecurityRegistry, SecurityRegistryClient, FLAG_MALICIOUS,
};
use ml_dsa::{Keypair, MlDsa65, SigningKey};
use soroban_sdk::{
    auth::{Context, ContractContext},
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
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
    approvers: [Address; 3],
}

fn keypair(seed: u8) -> SigningKey<MlDsa65> {
    SigningKey::<MlDsa65>::from_seed(&[seed; 32].into())
}

fn pk_bytes(env: &Env, sk: &SigningKey<MlDsa65>) -> BytesN<1952> {
    let enc = sk.verifying_key().encode();
    BytesN::from_array(env, &enc.as_slice().try_into().unwrap())
}

const RECOVERY_DELAY: u64 = 72 * 3_600;

fn recovery_sk() -> SigningKey<MlDsa65> {
    keypair(7)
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
    let approvers = [Address::generate(&env), Address::generate(&env), Address::generate(&env)];
    let policy = Policy {
        version: 1,
        allowed_tokens: vec![&env, token.clone()],
        max_per_tx: 1_000,
        daily_limit: 1_500,
        approvers: vec![&env, approvers[0].clone(), approvers[1].clone(), approvers[2].clone()],
        approval_threshold: 2,
        usd_limit: Vec::new(&env),
    };
    let account = env.register(
        ProtectedAccount,
        (
            pk_bytes(&env, &sk),
            reg_id.clone(),
            guardian.clone(),
            policy,
            None::<Passkey>,
            Some(RecoveryConfig { key: pk_bytes(&env, &recovery_sk()), delay: RECOVERY_DELAY }),
        ),
    );
    let client = ProtectedAccountClient::new(&env, &account);
    StellarAssetClient::new(&env, &token).mint(&account, &10_000);
    Fx { env, account, client, registry, publisher, guardian, token, sk, approvers }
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
    AegisSignature { ml_dsa: BytesN::from_array(&fx.env, &sig.as_slice().try_into().unwrap()), passkey: Vec::new(&fx.env) }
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
    let sig = AegisSignature { ml_dsa: BytesN::from_array(&fx.env, &raw), passkey: Vec::new(&fx.env) };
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

// ---- approval manager ----------------------------------------------------

const T0: u64 = 1_700_000_000;

fn open(fx: &Fx, to: &Address, amount: i128) -> PaymentRequest {
    let id = fx.client.request_payment(&fx.token, to, &amount, &(T0 + 3_600));
    fx.client.get_request(&id).unwrap()
}

/// Calls `execute(id)` with a real ML-DSA-signed authorization entry for the
/// account (full `__check_auth` path) and no sub-invocations: the token transfer
/// must be covered by invoker-contract auth, exactly as on the network.
fn execute_only(fx: &Fx, id: u64) -> Result<(), AccError> {
    use soroban_sdk::xdr::{
        HashIdPreimage, HashIdPreimageSorobanAuthorization, InvokeContractArgs, Limits, ScAddress, ScSymbol, ScVal,
        SorobanAddressCredentials, SorobanAuthorizationEntry, SorobanAuthorizedFunction, SorobanAuthorizedInvocation,
        SorobanCredentials, WriteXdr,
    };
    let env = &fx.env;
    static NONCE: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(1);
    let nonce = NONCE.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let expiration = env.ledger().sequence() + 100;
    let args: Vec<Val> = (id,).into_val(env);
    let invocation = SorobanAuthorizedInvocation {
        function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
            contract_address: ScAddress::try_from(&fx.account).unwrap(),
            function_name: ScSymbol("execute".try_into().unwrap()),
            args: args.iter().map(|v| ScVal::try_from_val(env, &v).unwrap()).collect::<std::vec::Vec<_>>().try_into().unwrap(),
        }),
        sub_invocations: Default::default(),
    };
    let preimage = HashIdPreimage::SorobanAuthorization(HashIdPreimageSorobanAuthorization {
        network_id: env.ledger().network_id().to_array().into(),
        nonce,
        signature_expiration_ledger: expiration,
        invocation: invocation.clone(),
    });
    let payload: BytesN<32> = env.crypto().sha256(&Bytes::from_slice(env, &preimage.to_xdr(Limits::none()).unwrap())).into();
    let sig = sign(fx, &fx.sk, &payload);
    let sig_val: Val = sig.into_val(env);
    env.set_auths(&[SorobanAuthorizationEntry {
        credentials: SorobanCredentials::Address(SorobanAddressCredentials {
            address: ScAddress::try_from(&fx.account).unwrap(),
            nonce,
            signature_expiration_ledger: expiration,
            signature: ScVal::try_from_val(env, &sig_val).unwrap(),
        }),
        root_invocation: invocation,
    }]);
    let r = fx.client.try_execute(&id);
    env.mock_all_auths();
    match r {
        Ok(_) => Ok(()),
        Err(Ok(e)) => Err(e),
        Err(Err(e)) => panic!("host error: {e:?}"),
    }
}

#[test]
fn approval_flow_executes_once_with_distinct_approvals() {
    let fx = setup();
    let to = Address::generate(&fx.env);
    let r = open(&fx, &to, 1_200);
    assert_eq!(r.status, RequestStatus::Pending);
    assert_eq!(r.intent_hash, intent_hash(&fx.env, &fx.account, r.id, &fx.token, &to, 1_200, 1, T0 + 3_600));

    assert_eq!(fx.client.approve(&r.id, &fx.approvers[0], &r.intent_hash), 1);
    assert_eq!(fx.client.try_approve(&r.id, &fx.approvers[0], &r.intent_hash), Err(Ok(AccError::DuplicateApproval)));
    assert_eq!(execute_only(&fx, r.id), Err(AccError::NotEnoughApprovals));
    assert_eq!(fx.client.approve(&r.id, &fx.approvers[1], &r.intent_hash), 2);

    assert_eq!(execute_only(&fx, r.id), Ok(()));
    let tok = TokenClient::new(&fx.env, &fx.token);
    assert_eq!(tok.balance(&to), 1_200);
    assert_eq!(fx.client.get_request(&r.id).unwrap().status, RequestStatus::Executed);
    assert_eq!(fx.client.spent_today(&fx.token), 1_200);
    // No double execution.
    assert_eq!(execute_only(&fx, r.id), Err(AccError::RequestClosed));
    assert_eq!(tok.balance(&to), 1_200);
}

#[test]
fn approval_requires_matching_intent_hash_and_listed_approver() {
    let fx = setup();
    let to = Address::generate(&fx.env);
    let r = open(&fx, &to, 1_200);
    let wrong = intent_hash(&fx.env, &fx.account, r.id, &fx.token, &to, 1_201, 1, T0 + 3_600);
    assert_eq!(fx.client.try_approve(&r.id, &fx.approvers[0], &wrong), Err(Ok(AccError::IntentMismatch)));
    let outsider = Address::generate(&fx.env);
    assert_eq!(fx.client.try_approve(&r.id, &outsider, &r.intent_hash), Err(Ok(AccError::NotApprover)));
    assert_eq!(fx.client.try_approve(&99, &fx.approvers[0], &r.intent_hash), Err(Ok(AccError::RequestNotFound)));
}

#[test]
fn approve_needs_the_approvers_own_auth() {
    let fx = setup();
    let to = Address::generate(&fx.env);
    let r = open(&fx, &to, 1_200);
    fx.env.set_auths(&[]);
    assert!(fx.client.try_approve(&r.id, &fx.approvers[0], &r.intent_hash).is_err());
    fx.env.mock_all_auths();
}

#[test]
fn execute_without_account_auth_fails() {
    let fx = setup();
    let to = Address::generate(&fx.env);
    let r = open(&fx, &to, 1_200);
    fx.client.approve(&r.id, &fx.approvers[0], &r.intent_hash);
    fx.client.approve(&r.id, &fx.approvers[1], &r.intent_hash);
    fx.env.set_auths(&[]);
    assert!(fx.client.try_execute(&r.id).is_err());
    fx.env.mock_all_auths();
    assert_eq!(TokenClient::new(&fx.env, &fx.token).balance(&to), 0);
}

#[test]
fn expired_request_cannot_be_approved_or_executed() {
    let fx = setup();
    let to = Address::generate(&fx.env);
    let r = open(&fx, &to, 1_200);
    fx.client.approve(&r.id, &fx.approvers[0], &r.intent_hash);
    fx.client.approve(&r.id, &fx.approvers[1], &r.intent_hash);
    fx.env.ledger().set_timestamp(T0 + 3_600);
    assert_eq!(fx.client.try_approve(&r.id, &fx.approvers[2], &r.intent_hash), Err(Ok(AccError::RequestExpired)));
    assert_eq!(execute_only(&fx, r.id), Err(AccError::RequestExpired));
}

#[test]
fn request_window_and_amount_bounds() {
    let fx = setup();
    let to = Address::generate(&fx.env);
    assert_eq!(fx.client.try_request_payment(&fx.token, &to, &1_200, &T0), Err(Ok(AccError::BadArguments)));
    assert_eq!(
        fx.client.try_request_payment(&fx.token, &to, &1_200, &(T0 + MAX_REQUEST_TTL_SECS + 1)),
        Err(Ok(AccError::BadArguments))
    );
    assert_eq!(fx.client.try_request_payment(&fx.token, &to, &0, &(T0 + 60)), Err(Ok(AccError::InvalidAmount)));
    let other = Address::generate(&fx.env);
    assert_eq!(fx.client.try_request_payment(&other, &to, &10, &(T0 + 60)), Err(Ok(AccError::TokenNotAllowed)));
}

#[test]
fn policy_change_invalidates_pending_approvals() {
    let fx = setup();
    let to = Address::generate(&fx.env);
    let r = open(&fx, &to, 1_200);
    fx.client.approve(&r.id, &fx.approvers[0], &r.intent_hash);
    fx.client.approve(&r.id, &fx.approvers[1], &r.intent_hash);
    let mut pol = fx.client.policy();
    pol.version = 2;
    fx.client.set_policy(&pol);
    assert_eq!(execute_only(&fx, r.id), Err(AccError::PolicyChanged));
    assert_eq!(fx.client.try_approve(&r.id, &fx.approvers[2], &r.intent_hash), Err(Ok(AccError::PolicyChanged)));
}

#[test]
fn execution_rechecks_registry_freeze_and_daily_limit() {
    let fx = setup();
    let to = Address::generate(&fx.env);
    let approve2 = |r: &PaymentRequest| {
        fx.client.approve(&r.id, &fx.approvers[0], &r.intent_hash);
        fx.client.approve(&r.id, &fx.approvers[1], &r.intent_hash);
    };

    // Recipient attested malicious after approval: still blocked at execution.
    let r = open(&fx, &to, 1_200);
    approve2(&r);
    fx.registry.attest(&fx.publisher, &to, &RegClass::Critical, &FLAG_MALICIOUS, &BytesN::from_array(&fx.env, &[7; 32]), &(T0 + 86_400));
    assert_eq!(execute_only(&fx, r.id), Err(AccError::RecipientBlocked));
    assert_eq!(fx.client.try_request_payment(&fx.token, &to, &1_200, &(T0 + 60)), Err(Ok(AccError::RecipientBlocked)));

    // Frozen account: neither request nor execution.
    let to2 = Address::generate(&fx.env);
    let r2 = open(&fx, &to2, 1_200);
    approve2(&r2);
    fx.client.freeze();
    assert_eq!(execute_only(&fx, r2.id), Err(AccError::Frozen));
    assert_eq!(fx.client.try_request_payment(&fx.token, &to2, &1_200, &(T0 + 60)), Err(Ok(AccError::Frozen)));
    fx.client.unfreeze();

    // Daily limit (1_500) still applies to approved payments.
    assert_eq!(execute_only(&fx, r2.id), Ok(()));
    let r3 = open(&fx, &to2, 1_100);
    approve2(&r3);
    assert_eq!(execute_only(&fx, r3.id), Err(AccError::DailyLimitExceeded));
}

#[test]
fn rejected_or_cancelled_requests_are_closed() {
    let fx = setup();
    let to = Address::generate(&fx.env);
    let r = open(&fx, &to, 1_200);
    fx.client.reject(&r.id, &fx.approvers[2]);
    assert_eq!(fx.client.try_approve(&r.id, &fx.approvers[0], &r.intent_hash), Err(Ok(AccError::RequestClosed)));
    let r2 = open(&fx, &to, 1_200);
    fx.client.cancel_request(&r2.id);
    assert_eq!(execute_only(&fx, r2.id), Err(AccError::RequestClosed));
    assert_eq!(fx.client.try_cancel_request(&r2.id), Err(Ok(AccError::RequestClosed)));
}

#[test]
fn removed_approver_no_longer_counts_and_invalid_policies_refused() {
    let fx = setup();
    let mut pol = fx.client.policy();
    pol.version = 2;
    pol.approval_threshold = 4;
    assert_eq!(fx.client.try_set_policy(&pol), Err(Ok(AccError::InvalidPolicy)));
    pol.approval_threshold = 1;
    pol.approvers = vec![&fx.env, fx.approvers[0].clone(), fx.approvers[0].clone()];
    assert_eq!(fx.client.try_set_policy(&pol), Err(Ok(AccError::InvalidPolicy)));
    pol.approvers = vec![&fx.env, fx.account.clone()];
    assert_eq!(fx.client.try_set_policy(&pol), Err(Ok(AccError::InvalidPolicy)));
    pol.approvers = Vec::new(&fx.env);
    pol.approval_threshold = 0;
    fx.client.set_policy(&pol);
    let to = Address::generate(&fx.env);
    assert_eq!(
        fx.client.try_request_payment(&fx.token, &to, &1_200, &(T0 + 60)),
        Err(Ok(AccError::ApprovalsNotConfigured))
    );
}

#[test]
fn direct_over_limit_transfer_still_refused_even_with_pending_request() {
    // An open, fully approved request does not unlock a direct transfer: only `execute` spends it.
    let fx = setup();
    let to = Address::generate(&fx.env);
    let r = open(&fx, &to, 1_200);
    fx.client.approve(&r.id, &fx.approvers[0], &r.intent_hash);
    fx.client.approve(&r.id, &fx.approvers[1], &r.intent_hash);
    let p = payload(&fx, 13);
    let sig = sign(&fx, &fx.sk, &p);
    assert_eq!(
        check(&fx, &p, &sig, &transfer_ctx(&fx, &fx.token, &fx.account, &to, 1_200)),
        Err(Some(AccError::ApprovalRequired))
    );
}


/// Golden vector shared with web/src/lib/stellar/approvals.test.ts.
#[test]
fn intent_hash_golden_vector() {
    let env = Env::default();
    let s = |a: &str| Address::from_str(&env, a);
    let h = intent_hash(
        &env,
        &s("CDWLOTBOANB5AMAFNDXLNFV4TG63KHOKPXMAPGRRUWQMXRLQ3LBLD6EZ"),
        7,
        &s("CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC"),
        &s("GDP32EETVM2INPR3TKXPSPOU3DYXYB6VQ7ZBHDVR564UZ64453PSOGOA"),
        1_500_000_000,
        3,
        1_765_000_000,
    );
    let hex: std::string::String = h.to_array().iter().map(|b| std::format!("{b:02x}")).collect();
    std::println!("intent_hash_golden={hex}");
    assert_eq!(hex, "e8f85b76e589091d130787e5f7d1d568a66997e7e1ba6a7e2c9885ac6935fa3a");
}

// ---- Hybrid mode (passkey AND ML-DSA) -----------------------------------

use p256::ecdsa::{signature::hazmat::PrehashSigner, Signature as P256Sig, SigningKey as P256Key};

const RP_ID: &[u8] = b"localhost";

fn p256_key() -> P256Key {
    P256Key::from_bytes(&[7u8; 32].into()).unwrap()
}

fn passkey_of(env: &Env, k: &P256Key) -> Passkey {
    let pt = k.verifying_key().to_encoded_point(false);
    Passkey {
        public_key: BytesN::from_array(env, &pt.as_bytes().try_into().unwrap()),
        credential_id: Bytes::from_slice(env, b"cred-1"),
        rp_id_hash: env.crypto().sha256(&Bytes::from_slice(env, RP_ID)).into(),
    }
}

struct Assertion {
    challenge: [u8; 32],
    rp: &'static [u8],
    flags: u8,
    corrupt_sig: bool,
}

fn assertion(env: &Env, k: &P256Key, a: Assertion) -> WebAuthnSig {
    let mut ad = Bytes::from(BytesN::<32>::from(env.crypto().sha256(&Bytes::from_slice(env, a.rp))));
    ad.push_back(a.flags);
    ad.append(&Bytes::from_slice(env, &[0, 0, 0, 1]));
    let ch = b64url_32(&a.challenge);
    let mut cd = std::vec::Vec::new();
    cd.extend_from_slice(b"{\"type\":\"webauthn.get\",\"challenge\":\"");
    cd.extend_from_slice(&ch);
    cd.extend_from_slice(b"\",\"origin\":\"http://localhost:3100\",\"crossOrigin\":false}");
    let cd = Bytes::from_slice(env, &cd);
    let mut signed = ad.clone();
    signed.append(&Bytes::from(env.crypto().sha256(&cd).to_bytes()));
    let digest = env.crypto().sha256(&signed).to_array();
    let sig: P256Sig = k.sign_prehash(&digest).unwrap();
    let sig = sig.normalize_s().unwrap_or(sig);
    let mut raw: [u8; 64] = sig.to_bytes().as_slice().try_into().unwrap();
    if a.corrupt_sig {
        raw[10] ^= 1;
    }
    WebAuthnSig { authenticator_data: ad, client_data_json: cd, signature: BytesN::from_array(env, &raw) }
}

fn good(p: &BytesN<32>) -> Assertion {
    Assertion { challenge: p.to_array(), rp: RP_ID, flags: 0x05, corrupt_sig: false }
}

fn hybrid() -> (Fx, P256Key) {
    let fx = setup();
    let k = p256_key();
    fx.client.set_passkey(&passkey_of(&fx.env, &k));
    (fx, k)
}

#[test]
fn b64url_matches_reference_vector() {
    let mut b = [0u8; 32];
    for (i, x) in b.iter_mut().enumerate() {
        *x = i as u8;
    }
    assert_eq!(&b64url_32(&b), b"AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8");
}

#[test]
fn hybrid_requires_passkey_and_ml_dsa_over_the_same_payload() {
    let (fx, k) = hybrid();
    assert_eq!(fx.client.security_mode(), MODE_HYBRID);
    let to = Address::generate(&fx.env);
    let p = payload(&fx, 40);
    let ctx = transfer_ctx(&fx, &fx.token, &fx.account, &to, 10);

    // ML-DSA alone is no longer enough.
    let ml_only = sign(&fx, &fx.sk, &p);
    assert_eq!(check(&fx, &p, &ml_only, &ctx), Err(Some(AccError::PasskeyRequired)));

    // Both factors over the same payload: authorized.
    let both = AegisSignature { passkey: vec![&fx.env, assertion(&fx.env, &k, good(&p))], ..ml_only.clone() };
    assert_eq!(check(&fx, &p, &both, &ctx), Ok(()));

    // Valid passkey but ML-DSA from another key: refused.
    let wrong_ml = AegisSignature { passkey: vec![&fx.env, assertion(&fx.env, &k, good(&p))], ..sign(&fx, &keypair(9), &p) };
    assert!(check(&fx, &p, &wrong_ml, &ctx).is_err());
}

#[test]
fn passkey_assertion_must_bind_payload_rp_and_flags() {
    let (fx, k) = hybrid();
    let to = Address::generate(&fx.env);
    let p = payload(&fx, 41);
    let ctx = transfer_ctx(&fx, &fx.token, &fx.account, &to, 10);
    let ml = sign(&fx, &fx.sk, &p);
    let with = |a: Assertion| AegisSignature { passkey: vec![&fx.env, assertion(&fx.env, &k, a)], ..ml.clone() };

    // Challenge for a different intent.
    assert_eq!(check(&fx, &p, &with(Assertion { challenge: [1; 32], ..good(&p) }), &ctx), Err(Some(AccError::PasskeyInvalid)));
    // Another relying party (phishing site).
    assert_eq!(check(&fx, &p, &with(Assertion { rp: b"evil.example", ..good(&p) }), &ctx), Err(Some(AccError::PasskeyInvalid)));
    // No user verification (UV) or no user presence (UP).
    assert_eq!(check(&fx, &p, &with(Assertion { flags: 0x01, ..good(&p) }), &ctx), Err(Some(AccError::PasskeyInvalid)));
    assert_eq!(check(&fx, &p, &with(Assertion { flags: 0x04, ..good(&p) }), &ctx), Err(Some(AccError::PasskeyInvalid)));
    // Corrupted P-256 signature traps in the host.
    assert!(check(&fx, &p, &with(Assertion { corrupt_sig: true, ..good(&p) }), &ctx).is_err());
    // Another passkey.
    let other = P256Key::from_bytes(&[8u8; 32].into()).unwrap();
    let forged = AegisSignature { passkey: vec![&fx.env, assertion(&fx.env, &other, good(&p))], ..ml.clone() };
    assert!(check(&fx, &p, &forged, &ctx).is_err());
}

#[test]
fn hybrid_policy_still_applies_after_both_signatures() {
    let (fx, k) = hybrid();
    let bad = Address::generate(&fx.env);
    fx.registry.attest(&fx.publisher, &bad, &RegClass::Critical, &FLAG_MALICIOUS, &BytesN::from_array(&fx.env, &[9; 32]), &(T0 + 86_400));
    let p = payload(&fx, 42);
    let sig = AegisSignature { passkey: vec![&fx.env, assertion(&fx.env, &k, good(&p))], ..sign(&fx, &fx.sk, &p) };
    assert_eq!(
        check(&fx, &p, &sig, &transfer_ctx(&fx, &fx.token, &fx.account, &bad, 10)),
        Err(Some(AccError::RecipientBlocked))
    );
}

#[test]
fn passkey_management_needs_account_auth_and_validates_key() {
    let fx = setup();
    assert_eq!(fx.client.security_mode(), MODE_QUANTUM);
    let k = p256_key();
    let mut pk = passkey_of(&fx.env, &k);
    fx.env.set_auths(&[]);
    assert!(fx.client.try_set_passkey(&pk).is_err());
    fx.env.mock_all_auths();
    let mut compressed = pk.public_key.to_array();
    compressed[0] = 0x02;
    let good_key = pk.public_key.clone();
    pk.public_key = BytesN::from_array(&fx.env, &compressed);
    assert_eq!(fx.client.try_set_passkey(&pk), Err(Ok(AccError::PasskeyInvalid)));
    pk.public_key = good_key;
    fx.client.set_passkey(&pk);
    assert_eq!(fx.client.passkey(), Some(pk));
    fx.env.set_auths(&[]);
    assert!(fx.client.try_remove_passkey().is_err());
    fx.env.mock_all_auths();
    fx.client.remove_passkey();
    assert_eq!(fx.client.security_mode(), MODE_QUANTUM);
}

#[test]
fn constructor_can_deploy_directly_in_hybrid_mode() {
    let fx = setup();
    let k = p256_key();
    let policy = fx.client.policy();
    let reg = Address::generate(&fx.env);
    let id = fx.env.register(ProtectedAccount, (pk_bytes(&fx.env, &fx.sk), reg, fx.guardian.clone(), policy, Some(passkey_of(&fx.env, &k)), None::<RecoveryConfig>));
    assert_eq!(ProtectedAccountClient::new(&fx.env, &id).security_mode(), MODE_HYBRID);
}

// ---- USD limit (SEP-40 feed, Reflector-compatible) ------------------------

mod feed {
    use crate::{OracleAsset, PriceData};
    use soroban_sdk::{contract, contractimpl, Env};

    /// Minimal SEP-40 feed: `lastprice` and `decimals`, like Reflector Pulse.
    #[contract]
    pub struct MockFeed;

    #[contractimpl]
    impl MockFeed {
        pub fn set(env: Env, asset: OracleAsset, price: i128, timestamp: u64) {
            env.storage().instance().set(&asset, &PriceData { price, timestamp });
        }
        pub fn lastprice(env: Env, asset: OracleAsset) -> Option<PriceData> {
            env.storage().instance().get(&asset)
        }
        pub fn decimals(_env: Env) -> u32 {
            14
        }
    }
}
use feed::{MockFeed, MockFeedClient};

/// XLM at $0.12 with 14 feed decimals; limit $0.0001000 (1_000 in 7 decimals):
/// usd7 = amount * price / 10^14, so 1_000 stroops = 120 usd7.
const XLM_PRICE: i128 = 12_000_000_000_000;

fn with_usd_limit(fx: &Fx, max_age: u64) -> MockFeedClient<'static> {
    let feed_id = fx.env.register(MockFeed, ());
    let feed = MockFeedClient::new(&fx.env, &feed_id);
    let xlm = OracleAsset::Other(Symbol::new(&fx.env, "XLM"));
    feed.set(&xlm, &XLM_PRICE, &(T0 - 60));
    let mut pol = fx.client.policy();
    pol.version += 1;
    pol.max_per_tx = 1_000_000;
    pol.daily_limit = 1_000_000;
    pol.usd_limit = vec![
        &fx.env,
        UsdLimit {
            oracle: feed_id,
            max_per_tx_usd: 1_000,
            max_price_age: max_age,
            assets: vec![&fx.env, UsdAsset { token: fx.token.clone(), feed_asset: xlm, token_decimals: 7 }],
        },
    ];
    fx.client.set_policy(&pol);
    feed
}

fn direct(fx: &Fx, b: u8, amount: i128) -> Result<(), Option<AccError>> {
    let to = Address::generate(&fx.env);
    let p = payload(fx, b);
    let sig = sign(fx, &fx.sk, &p);
    check(fx, &p, &sig, &transfer_ctx(fx, &fx.token, &fx.account, &to, amount))
}

#[test]
fn demo_d_usd_value_above_limit_requires_approval() {
    let fx = setup();
    with_usd_limit(&fx, 900);
    assert_eq!(fx.client.quote_usd(&fx.token, &8_000), (960, T0 - 60));
    assert_eq!(direct(&fx, 40, 8_000), Ok(()));
    assert_eq!(fx.client.quote_usd(&fx.token, &9_000).0, 1_080);
    assert_eq!(direct(&fx, 41, 9_000), Err(Some(AccError::ApprovalRequired)));
    // Exactly at the limit is allowed: 8_334 stroops = 1_000.08 usd7, rounded down to 1_000.
    assert_eq!(fx.client.quote_usd(&fx.token, &8_334).0, 1_000);
    assert_eq!(direct(&fx, 42, 8_334), Ok(()));
}

#[test]
fn usd_limit_follows_the_live_price() {
    let fx = setup();
    let feed = with_usd_limit(&fx, 900);
    let xlm = OracleAsset::Other(Symbol::new(&fx.env, "XLM"));
    assert_eq!(direct(&fx, 43, 8_000), Ok(()));
    // Price doubles: the same amount is now above the USD limit.
    feed.set(&xlm, &(XLM_PRICE * 2), &T0);
    assert_eq!(direct(&fx, 44, 8_000), Err(Some(AccError::ApprovalRequired)));
}

#[test]
fn usd_valuation_fails_closed() {
    let fx = setup();
    let feed = with_usd_limit(&fx, 900);
    let xlm = OracleAsset::Other(Symbol::new(&fx.env, "XLM"));
    // Stale: older than max_price_age.
    fx.env.ledger().set_timestamp(T0 + 900);
    assert_eq!(direct(&fx, 45, 10), Err(Some(AccError::PriceStale)));
    assert_eq!(fx.client.try_quote_usd(&fx.token, &10), Err(Ok(AccError::PriceStale)));
    // Fresh again, but a non-positive price is refused.
    feed.set(&xlm, &0, &(T0 + 900));
    assert_eq!(direct(&fx, 46, 10), Err(Some(AccError::PriceUnavailable)));
    // Missing price for the mapped asset.
    let mut pol = fx.client.policy();
    let mut lim = pol.usd_limit.get(0).unwrap();
    let mut a = lim.assets.get(0).unwrap();
    a.feed_asset = OracleAsset::Other(Symbol::new(&fx.env, "NOPE"));
    lim.assets = vec![&fx.env, a];
    pol.usd_limit = vec![&fx.env, lim];
    pol.version += 1;
    fx.client.set_policy(&pol);
    assert_eq!(direct(&fx, 47, 10), Err(Some(AccError::PriceUnavailable)));
}

#[test]
fn unmapped_token_and_overflow_fail_closed() {
    let fx = setup();
    let feed = with_usd_limit(&fx, 900);
    // Allowed token without a feed mapping: no direct payment.
    let admin = Address::generate(&fx.env);
    let other = fx.env.register_stellar_asset_contract_v2(admin).address();
    let mut pol = fx.client.policy();
    pol.allowed_tokens.push_back(other.clone());
    pol.version += 1;
    fx.client.set_policy(&pol);
    let to = Address::generate(&fx.env);
    let p = payload(&fx, 48);
    let sig = sign(&fx, &fx.sk, &p);
    assert_eq!(check(&fx, &p, &sig, &transfer_ctx(&fx, &other, &fx.account, &to, 1)), Err(Some(AccError::PriceUnavailable)));
    // A value too large to compute is treated as above the limit.
    let xlm = OracleAsset::Other(Symbol::new(&fx.env, "XLM"));
    feed.set(&xlm, &(i128::MAX / 2), &T0);
    let mut pol = fx.client.policy();
    pol.max_per_tx = i128::MAX;
    pol.daily_limit = i128::MAX;
    pol.version += 1;
    fx.client.set_policy(&pol);
    assert_eq!(direct(&fx, 49, 1_000), Err(Some(AccError::ApprovalRequired)));
}

#[test]
fn approval_path_still_pays_above_the_usd_limit() {
    let fx = setup();
    with_usd_limit(&fx, 900);
    let to = Address::generate(&fx.env);
    let r = open(&fx, &to, 9_000);
    fx.client.approve(&r.id, &fx.approvers[0], &r.intent_hash);
    fx.client.approve(&r.id, &fx.approvers[1], &r.intent_hash);
    assert_eq!(execute_only(&fx, r.id), Ok(()));
    assert_eq!(TokenClient::new(&fx.env, &fx.token).balance(&to), 9_000);
}

#[test]
fn invalid_usd_limits_rejected() {
    let fx = setup();
    with_usd_limit(&fx, 900);
    let base = fx.client.policy();
    let bad = |f: &dyn Fn(&mut UsdLimit)| {
        let mut pol = base.clone();
        pol.version += 1;
        let mut l = pol.usd_limit.get(0).unwrap();
        f(&mut l);
        pol.usd_limit = vec![&fx.env, l];
        fx.client.try_set_policy(&pol)
    };
    assert_eq!(bad(&|l| l.max_per_tx_usd = 0), Err(Ok(AccError::InvalidPolicy)));
    assert_eq!(bad(&|l| l.max_price_age = 0), Err(Ok(AccError::InvalidPolicy)));
    assert_eq!(bad(&|l| l.max_price_age = MAX_PRICE_AGE_LIMIT + 1), Err(Ok(AccError::InvalidPolicy)));
    assert_eq!(bad(&|l| l.assets = Vec::new(&fx.env)), Err(Ok(AccError::InvalidPolicy)));
    assert_eq!(bad(&|l| l.oracle = fx.account.clone()), Err(Ok(AccError::InvalidPolicy)));
    assert_eq!(
        bad(&|l| {
            let a = l.assets.get(0).unwrap();
            l.assets.push_back(a);
        }),
        Err(Ok(AccError::InvalidPolicy))
    );
    // Two limits are refused; removing the limit is allowed.
    let mut pol = base.clone();
    pol.version += 1;
    let l = pol.usd_limit.get(0).unwrap();
    pol.usd_limit.push_back(l);
    assert_eq!(fx.client.try_set_policy(&pol), Err(Ok(AccError::InvalidPolicy)));
    pol.usd_limit = Vec::new(&fx.env);
    fx.client.set_policy(&pol);
    assert_eq!(direct(&fx, 50, 9_000), Ok(()));
}

// ---- recovery key (code v5) -----------------------------------------------

fn recovery_sig(fx: &Fx, sk: &SigningKey<MlDsa65>, nonce: u64, new_key: &BytesN<1952>) -> BytesN<3309> {
    let msg = recovery_message(&fx.env, &fx.account, nonce, new_key);
    let mut buf = std::vec![0u8; msg.len() as usize];
    msg.copy_into_slice(&mut buf);
    let sig = sk.expanded_key().sign_deterministic(&buf, RECOVERY_CONTEXT).unwrap().encode();
    BytesN::from_array(&fx.env, &sig.as_slice().try_into().unwrap())
}

/// Runs `__check_auth` for a plain transfer signed by `sk`.
fn transfer_signed_by(fx: &Fx, sk: &SigningKey<MlDsa65>, b: u8) -> Result<(), Option<AccError>> {
    let p = payload(fx, b);
    let to = Address::generate(&fx.env);
    check(fx, &p, &sign(fx, sk, &p), &transfer_ctx(fx, &fx.token, &fx.account, &to, 10))
}

#[test]
fn recovery_replaces_the_key_only_after_the_timelock() {
    let fx = setup();
    let new_sk = keypair(8);
    let new_pk = pk_bytes(&fx.env, &new_sk);
    assert_eq!(fx.client.recovery().unwrap().delay, RECOVERY_DELAY);
    assert_eq!(fx.client.recovery_msg(&new_pk), recovery_message(&fx.env, &fx.account, 0, &new_pk));

    // Anyone can submit; the recovery signature is the proof. No account auth.
    fx.env.set_auths(&[]);
    let unlock = fx.client.begin_recovery(&new_pk, &recovery_sig(&fx, &recovery_sk(), 0, &new_pk));
    assert_eq!(unlock, T0 + RECOVERY_DELAY);
    let p = fx.client.pending_recovery().unwrap();
    assert_eq!((p.new_key.clone(), p.nonce, p.started_at), (new_pk.clone(), 0, T0));
    assert_eq!(fx.client.recovery_nonce(), 1);

    // During the wait the old key still rules and the new one does nothing.
    assert_eq!(fx.client.try_finish_recovery(), Err(Ok(AccError::RecoveryLocked)));
    fx.env.ledger().set_timestamp(T0 + RECOVERY_DELAY - 1);
    assert_eq!(fx.client.try_finish_recovery(), Err(Ok(AccError::RecoveryLocked)));
    assert_eq!(transfer_signed_by(&fx, &fx.sk, 1), Ok(()));
    assert!(transfer_signed_by(&fx, &new_sk, 2).is_err());

    // After it, anyone may finish; the new key takes over and the old one is dead.
    fx.env.ledger().set_timestamp(T0 + RECOVERY_DELAY);
    fx.client.finish_recovery();
    assert_eq!(fx.client.pq_key(), new_pk);
    assert_eq!(fx.client.pending_recovery(), None);
    assert_eq!(fx.client.try_finish_recovery(), Err(Ok(AccError::NoPendingRecovery)));
    assert!(transfer_signed_by(&fx, &fx.sk, 3).is_err());
    assert_eq!(transfer_signed_by(&fx, &new_sk, 4), Ok(()));
    // The backup key stays configured for next time.
    assert_eq!(fx.client.recovery().unwrap().key, pk_bytes(&fx.env, &recovery_sk()));
}

#[test]
fn recovery_signature_must_come_from_the_recovery_key_and_bind_key_and_nonce() {
    let fx = setup();
    let new_pk = pk_bytes(&fx.env, &keypair(8));
    let other_pk = pk_bytes(&fx.env, &keypair(9));
    fx.env.set_auths(&[]);
    // The account key is not the recovery key.
    assert!(fx.client.try_begin_recovery(&new_pk, &recovery_sig(&fx, &fx.sk, 0, &new_pk)).is_err());
    // A signature for one new key cannot install another.
    assert!(fx.client.try_begin_recovery(&other_pk, &recovery_sig(&fx, &recovery_sk(), 0, &new_pk)).is_err());
    // A signature for a future nonce is refused.
    assert!(fx.client.try_begin_recovery(&new_pk, &recovery_sig(&fx, &recovery_sk(), 1, &new_pk)).is_err());
    // An account auth signature (other context) is not a recovery signature.
    let msg = recovery_message(&fx.env, &fx.account, 0, &new_pk);
    let mut buf = std::vec![0u8; msg.len() as usize];
    msg.copy_into_slice(&mut buf);
    let wrong_ctx = recovery_sk().expanded_key().sign_deterministic(&buf, ML_DSA_CONTEXT).unwrap().encode();
    let wrong_ctx = BytesN::from_array(&fx.env, &wrong_ctx.as_slice().try_into().unwrap());
    assert!(fx.client.try_begin_recovery(&new_pk, &wrong_ctx).is_err());
    assert_eq!(fx.client.pending_recovery(), None);
    assert_eq!(fx.client.recovery_nonce(), 0);
}

#[test]
fn owner_cancels_and_a_cancelled_signature_cannot_be_replayed() {
    let fx = setup();
    let attacker_pk = pk_bytes(&fx.env, &keypair(66));
    let sig0 = recovery_sig(&fx, &recovery_sk(), 0, &attacker_pk);
    fx.env.set_auths(&[]);
    fx.client.begin_recovery(&attacker_pk, &sig0);
    // A second start while one is pending is refused.
    assert_eq!(fx.client.try_begin_recovery(&attacker_pk, &sig0), Err(Ok(AccError::RecoveryPending)));
    // Cancelling needs the account (ML-DSA) auth.
    assert!(fx.client.try_cancel_recovery().is_err());
    fx.env.mock_all_auths();
    fx.client.cancel_recovery();
    assert_eq!(fx.client.pending_recovery(), None);
    assert_eq!(fx.client.try_cancel_recovery(), Err(Ok(AccError::NoPendingRecovery)));
    // The old signature covered nonce 0; the contract now expects 1.
    fx.env.set_auths(&[]);
    assert!(fx.client.try_begin_recovery(&attacker_pk, &sig0).is_err());
    fx.env.ledger().set_timestamp(T0 + RECOVERY_DELAY + 1);
    assert_eq!(fx.client.try_finish_recovery(), Err(Ok(AccError::NoPendingRecovery)));
    assert_eq!(fx.client.pq_key(), pk_bytes(&fx.env, &fx.sk));
}

#[test]
fn set_recovery_needs_account_auth_validates_and_discards_pending() {
    let fx = setup();
    let new_rec = RecoveryConfig { key: pk_bytes(&fx.env, &keypair(10)), delay: MIN_RECOVERY_DELAY };
    fx.env.set_auths(&[]);
    assert!(fx.client.try_set_recovery(&Some(new_rec.clone())).is_err());
    assert!(fx.client.try_set_recovery(&None).is_err());
    fx.env.mock_all_auths();
    let same_as_account = RecoveryConfig { key: pk_bytes(&fx.env, &fx.sk), delay: 3_600 };
    assert_eq!(fx.client.try_set_recovery(&Some(same_as_account)), Err(Ok(AccError::InvalidRecovery)));
    let too_short = RecoveryConfig { delay: MIN_RECOVERY_DELAY - 1, ..new_rec.clone() };
    assert_eq!(fx.client.try_set_recovery(&Some(too_short)), Err(Ok(AccError::InvalidRecovery)));
    let too_long = RecoveryConfig { delay: MAX_RECOVERY_DELAY + 1, ..new_rec.clone() };
    assert_eq!(fx.client.try_set_recovery(&Some(too_long)), Err(Ok(AccError::InvalidRecovery)));

    // A pending recovery from the old backup key dies with the key change.
    let new_pk = pk_bytes(&fx.env, &keypair(8));
    fx.client.begin_recovery(&new_pk, &recovery_sig(&fx, &recovery_sk(), 0, &new_pk));
    fx.client.set_recovery(&Some(new_rec.clone()));
    assert_eq!(fx.client.pending_recovery(), None);
    assert_eq!(fx.client.recovery(), Some(new_rec));
    // The old backup key can no longer start anything.
    fx.env.set_auths(&[]);
    assert!(fx.client.try_begin_recovery(&new_pk, &recovery_sig(&fx, &recovery_sk(), 1, &new_pk)).is_err());
    fx.env.mock_all_auths();
    fx.client.set_recovery(&None);
    assert_eq!(fx.client.recovery(), None);
    assert_eq!(fx.client.try_begin_recovery(&new_pk, &recovery_sig(&fx, &keypair(10), 1, &new_pk)), Err(Ok(AccError::RecoveryNotConfigured)));
}

#[test]
fn finished_recovery_drops_the_passkey_so_a_lost_device_cannot_lock_the_account() {
    let (fx, _k) = hybrid();
    assert_eq!(fx.client.security_mode(), MODE_HYBRID);
    let new_sk = keypair(8);
    let new_pk = pk_bytes(&fx.env, &new_sk);
    fx.env.set_auths(&[]);
    fx.client.begin_recovery(&new_pk, &recovery_sig(&fx, &recovery_sk(), 0, &new_pk));
    fx.env.ledger().set_timestamp(T0 + RECOVERY_DELAY);
    fx.client.finish_recovery();
    assert_eq!(fx.client.security_mode(), MODE_QUANTUM);
    assert_eq!(transfer_signed_by(&fx, &new_sk, 5), Ok(()));
}

#[test]
#[should_panic]
fn constructor_rejects_a_recovery_key_equal_to_the_account_key() {
    let fx = setup();
    let pk = pk_bytes(&fx.env, &fx.sk);
    let reg = Address::generate(&fx.env);
    fx.env.register(
        ProtectedAccount,
        (pk.clone(), reg, fx.guardian.clone(), fx.client.policy(), None::<Passkey>, Some(RecoveryConfig { key: pk, delay: 3_600 })),
    );
}

#[test]
fn recovery_does_not_bypass_freeze_or_policy() {
    let fx = setup();
    let new_sk = keypair(8);
    let new_pk = pk_bytes(&fx.env, &new_sk);
    fx.client.freeze();
    fx.env.set_auths(&[]);
    fx.client.begin_recovery(&new_pk, &recovery_sig(&fx, &recovery_sk(), 0, &new_pk));
    fx.env.ledger().set_timestamp(T0 + RECOVERY_DELAY);
    fx.client.finish_recovery();
    // Still frozen: the new key must explicitly unfreeze (self-auth), and policy still applies.
    assert_eq!(transfer_signed_by(&fx, &new_sk, 6), Err(Some(AccError::Frozen)));
    let p = payload(&fx, 7);
    let to = Address::generate(&fx.env);
    assert_eq!(
        check(&fx, &p, &sign(&fx, &new_sk, &p), &transfer_ctx(&fx, &fx.token, &fx.account, &to, 5_000)),
        Err(Some(AccError::Frozen))
    );
}

// ---- quantum boundary invariants and adversarial tests --------------------

/// Grants every classical party (guardian, all approvers, an arbitrary fee
/// payer) auth for exactly this invocation, and nothing for the account.
fn classical_only(fx: &Fx, contract: &Address, fn_name: &'static str, args: Vec<Val>) {
    let fee_payer = Address::generate(&fx.env);
    let parties = [fx.guardian.clone(), fx.approvers[0].clone(), fx.approvers[1].clone(), fx.approvers[2].clone(), fee_payer];
    let invoke = MockAuthInvoke { contract, fn_name, args, sub_invokes: &[] };
    let auths: std::vec::Vec<MockAuth> = parties.iter().map(|a| MockAuth { address: a, invoke: &invoke }).collect();
    fx.env.mock_auths(&auths);
}

/// D: no fund-moving, key, policy, passkey, recovery or freeze-lifting path
/// is reachable with classical signatures alone. Each entry point is called
/// with auth granted to every classical party and must fail; the state must
/// be unchanged afterwards.
#[test]
fn quantum_boundary_classical_signers_cannot_reach_any_privileged_entry_point() {
    let fx = setup();
    let env = &fx.env;
    let to = Address::generate(env);
    let r = open(&fx, &to, 1_200);
    fx.client.approve(&r.id, &fx.approvers[0], &r.intent_hash);
    fx.client.approve(&r.id, &fx.approvers[1], &r.intent_hash);
    let before_key = fx.client.pq_key();
    let before_policy = fx.client.policy();
    let before_rec = fx.client.recovery();
    let token = TokenClient::new(env, &fx.token);
    let bal = token.balance(&fx.account);

    let mut weaker = before_policy.clone();
    weaker.version += 1;
    weaker.max_per_tx = i128::MAX;
    weaker.daily_limit = i128::MAX;
    let new_key = pk_bytes(env, &keypair(66));
    let rec = RecoveryConfig { key: pk_bytes(env, &keypair(67)), delay: MIN_RECOVERY_DELAY };
    let k = p256_key();
    let pk = passkey_of(env, &k);

    // Direct token transfer out of the account.
    classical_only(&fx, &fx.token, "transfer", (fx.account.clone(), to.clone(), 10i128).into_val(env));
    assert!(token.try_transfer(&fx.account, &to, &10).is_err(), "transfer");
    classical_only(&fx, &fx.account, "execute", (r.id,).into_val(env));
    assert!(fx.client.try_execute(&r.id).is_err(), "execute");
    classical_only(&fx, &fx.account, "request_payment", (fx.token.clone(), to.clone(), 5i128, T0 + 60).into_val(env));
    assert!(fx.client.try_request_payment(&fx.token, &to, &5, &(T0 + 60)).is_err(), "request_payment");
    classical_only(&fx, &fx.account, "cancel_request", (r.id,).into_val(env));
    assert!(fx.client.try_cancel_request(&r.id).is_err(), "cancel_request");
    classical_only(&fx, &fx.account, "set_policy", (weaker.clone(),).into_val(env));
    assert!(fx.client.try_set_policy(&weaker).is_err(), "set_policy");
    classical_only(&fx, &fx.account, "rotate_pq_key", (new_key.clone(),).into_val(env));
    assert!(fx.client.try_rotate_pq_key(&new_key).is_err(), "rotate_pq_key");
    classical_only(&fx, &fx.account, "set_passkey", (pk.clone(),).into_val(env));
    assert!(fx.client.try_set_passkey(&pk).is_err(), "set_passkey");
    classical_only(&fx, &fx.account, "remove_passkey", ().into_val(env));
    assert!(fx.client.try_remove_passkey().is_err(), "remove_passkey");
    classical_only(&fx, &fx.account, "set_recovery", (Some(rec.clone()),).into_val(env));
    assert!(fx.client.try_set_recovery(&Some(rec.clone())).is_err(), "set_recovery");
    // Positive controls: the same mock grants work where a classical party is
    // the right signer (approve by an approver, freeze by the guardian), so the
    // failures above are due to the missing ML-DSA account auth.
    classical_only(&fx, &fx.account, "approve", (r.id, fx.approvers[2].clone(), r.intent_hash.clone()).into_val(env));
    assert_eq!(fx.client.approve(&r.id, &fx.approvers[2], &r.intent_hash), 3);
    classical_only(&fx, &fx.account, "freeze", ().into_val(env));
    fx.client.freeze();
    assert!(fx.client.is_frozen());
    classical_only(&fx, &fx.account, "unfreeze", ().into_val(env));
    assert!(fx.client.try_unfreeze().is_err(), "unfreeze");
    // begin_recovery takes no account auth: its proof is an ML-DSA recovery signature.
    let zero_sig = BytesN::from_array(env, &[0u8; 3309]);
    classical_only(&fx, &fx.account, "begin_recovery", (new_key.clone(), zero_sig.clone()).into_val(env));
    assert!(fx.client.try_begin_recovery(&new_key, &zero_sig).is_err(), "begin_recovery");

    fx.env.mock_all_auths();
    assert_eq!(fx.client.pq_key(), before_key);
    assert_eq!(fx.client.policy(), before_policy);
    assert_eq!(fx.client.recovery(), before_rec);
    assert_eq!(fx.client.passkey(), None);
    assert_eq!(fx.client.pending_recovery(), None);
    assert_eq!(fx.client.get_request(&r.id).unwrap().status, RequestStatus::Pending);
    assert_eq!(token.balance(&fx.account), bal);
    assert_eq!(token.balance(&to), 0);
}

/// Deterministic xorshift for reproducible adversarial inputs.
struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
}

#[test]
fn fuzz_any_single_bit_flip_in_signature_or_payload_is_refused() {
    let fx = setup();
    let to = Address::generate(&fx.env);
    let ctx = transfer_ctx(&fx, &fx.token, &fx.account, &to, 10);
    let p = payload(&fx, 77);
    let good = sign(&fx, &fx.sk, &p);
    assert_eq!(check(&fx, &p, &good, &ctx), Ok(()));
    let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
    for _ in 0..48 {
        let mut raw = good.ml_dsa.to_array();
        let bit = (rng.next() % (3309 * 8)) as usize;
        raw[bit / 8] ^= 1 << (bit % 8);
        let bad = AegisSignature { ml_dsa: BytesN::from_array(&fx.env, &raw), passkey: Vec::new(&fx.env) };
        assert!(check(&fx, &p, &bad, &ctx).is_err(), "signature bit {bit}");

        let mut pb = p.to_array();
        let bit = (rng.next() % 256) as usize;
        pb[bit / 8] ^= 1 << (bit % 8);
        assert!(check(&fx, &BytesN::from_array(&fx.env, &pb), &good, &ctx).is_err(), "payload bit {bit}");
    }
}

#[test]
fn every_non_transfer_call_with_a_valid_signature_is_refused() {
    let fx = setup();
    let other = Address::generate(&fx.env);
    let p = payload(&fx, 78);
    let sig = sign(&fx, &fx.sk, &p);
    for f in ["approve", "burn", "burn_from", "transfer_from", "set_admin", "mint", "clawback", "set_authorized", "upgrade", "swap"] {
        let ctx = vec![
            &fx.env,
            Context::Contract(ContractContext {
                contract: fx.token.clone(),
                fn_name: Symbol::new(&fx.env, f),
                args: (fx.account.clone(), other.clone(), 1i128).into_val(&fx.env),
            }),
        ];
        assert_eq!(check(&fx, &p, &sig, &ctx), Err(Some(AccError::OperationNotAllowed)), "{f}");
    }
    // A transfer whose `from` is not the account, or with malformed arguments, is refused too.
    let ctx = transfer_ctx(&fx, &fx.token, &other, &other, 1);
    assert_eq!(check(&fx, &p, &sig, &ctx), Err(Some(AccError::BadArguments)));
    let ctx = vec![
        &fx.env,
        Context::Contract(ContractContext { contract: fx.token.clone(), fn_name: Symbol::new(&fx.env, "transfer"), args: (fx.account.clone(),).into_val(&fx.env) }),
    ];
    assert_eq!(check(&fx, &p, &sig, &ctx), Err(Some(AccError::BadArguments)));
    // One bad context in a batch refuses the whole authorization.
    let mut batch = transfer_ctx(&fx, &fx.token, &fx.account, &other, 1);
    batch.push_back(Context::Contract(ContractContext { contract: fx.token.clone(), fn_name: Symbol::new(&fx.env, "approve"), args: (fx.account.clone(), other.clone(), 1i128, 0u32).into_val(&fx.env) }));
    assert_eq!(check(&fx, &p, &sig, &batch), Err(Some(AccError::OperationNotAllowed)));
}

#[test]
fn fuzz_approvals_bind_the_exact_intent_hash() {
    let fx = setup();
    let to = Address::generate(&fx.env);
    let r = open(&fx, &to, 1_200);
    let mut rng = Rng(0xD1B5_4A32_D192_ED03);
    for _ in 0..32 {
        let mut h = r.intent_hash.to_array();
        let bit = (rng.next() % 256) as usize;
        h[bit / 8] ^= 1 << (bit % 8);
        assert_eq!(fx.client.try_approve(&r.id, &fx.approvers[0], &BytesN::from_array(&fx.env, &h)), Err(Ok(AccError::IntentMismatch)));
    }
    assert!(fx.client.get_request(&r.id).unwrap().approvals.is_empty());
}

#[test]
fn split_payments_cannot_bypass_the_daily_limit() {
    let fx = setup();
    let to = Address::generate(&fx.env);
    // daily_limit 1_500, max_per_tx 1_000: many small payments stop at the cap.
    let mut paid = 0i128;
    for i in 0..20u8 {
        let p = payload(&fx, 100 + i);
        match check(&fx, &p, &sign(&fx, &fx.sk, &p), &transfer_ctx(&fx, &fx.token, &fx.account, &to, 99)) {
            Ok(()) => paid += 99,
            Err(e) => {
                assert_eq!(e, Some(AccError::DailyLimitExceeded));
                break;
            }
        }
    }
    assert_eq!(paid, 99 * 15);
    assert!(paid <= 1_500);
}

#[test]
fn rotating_the_key_discards_a_pending_recovery() {
    let fx = setup();
    let thief_pk = pk_bytes(&fx.env, &keypair(66));
    fx.env.set_auths(&[]);
    fx.client.begin_recovery(&thief_pk, &recovery_sig(&fx, &recovery_sk(), 0, &thief_pk));
    fx.env.mock_all_auths();
    let rotated = pk_bytes(&fx.env, &keypair(12));
    fx.client.rotate_pq_key(&rotated);
    assert_eq!(fx.client.pending_recovery(), None);
    fx.env.ledger().set_timestamp(T0 + RECOVERY_DELAY + 1);
    assert_eq!(fx.client.try_finish_recovery(), Err(Ok(AccError::NoPendingRecovery)));
    assert_eq!(fx.client.pq_key(), rotated);
}
