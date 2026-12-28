#![cfg(test)]

use super::*;
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::{
    auth::ContractContext,
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, IntoVal, Symbol,
};

struct Setup {
    env: Env,
    owner: Address,
    agent: Address,
    merchant: Address,
    stranger: Address,
    owner_signing: SigningKey,
    agent_signing: SigningKey,
    token: Address,
    leash: Address,
    client: LeashClient<'static>,
}

fn signing_key(seed: u8) -> SigningKey {
    SigningKey::from_bytes(&[seed; 32])
}

fn pubkey(env: &Env, key: &SigningKey) -> BytesN<32> {
    BytesN::from_array(env, &key.verifying_key().to_bytes())
}

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
    });

    let owner = Address::generate(&env);
    let agent = Address::generate(&env);
    let merchant = Address::generate(&env);
    let stranger = Address::generate(&env);
    let token_admin = Address::generate(&env);

    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token = sac.address();
    StellarAssetClient::new(&env, &token).mint(&owner, &1_000_0000000);

    let owner_signing = signing_key(7);
    let agent_signing = signing_key(9);
    let leash = env.register(
        Leash,
        (
            owner.clone(),
            pubkey(&env, &owner_signing),
            token.clone(),
        ),
    );
    let client = LeashClient::new(&env, &leash);

    Setup {
        env,
        owner,
        agent,
        merchant,
        stranger,
        owner_signing,
        agent_signing,
        token,
        leash,
        client,
    }
}

fn grant_default(s: &Setup) {
    let expiry = s.env.ledger().timestamp() + 7 * DAY_SECS;
    s.client.grant(
        &s.agent,
        &pubkey(&s.env, &s.agent_signing),
        &100_0000000, // 100 token daily
        &10_0000000,  // 10 token per payment
        &expiry,
        &vec![&s.env, s.merchant.clone()],
    );
}

fn fund(s: &Setup, amount: i128) {
    s.client.deposit(&s.owner, &amount);
}

#[test]
fn deposit_increases_wallet_balance() {
    let s = setup();
    fund(&s, 50_0000000);
    let budget = s.client.get_budget();
    assert_eq!(budget.balance, 50_0000000);
    assert_eq!(TokenClient::new(&s.env, &s.token).balance(&s.owner), 950_0000000);
}

#[test]
fn agent_can_pay_allowlisted_recipient_within_limits() {
    let s = setup();
    fund(&s, 50_0000000);
    grant_default(&s);

    s.client.pay(&s.merchant, &5_0000000);

    assert_eq!(
        TokenClient::new(&s.env, &s.token).balance(&s.merchant),
        5_0000000
    );
    let budget = s.client.get_budget();
    assert_eq!(budget.spent_today, 5_0000000);
    assert_eq!(budget.remaining_today, 95_0000000);
    assert_eq!(budget.balance, 45_0000000);
}

#[test]
fn pay_rejects_recipient_not_on_allowlist() {
    let s = setup();
    fund(&s, 50_0000000);
    grant_default(&s);

    let err = s.client.try_pay(&s.stranger, &1_0000000).unwrap_err().unwrap();
    assert_eq!(err, Error::NotAllowlisted);
}

#[test]
fn pay_above_per_tx_max_requires_approval() {
    let s = setup();
    fund(&s, 50_0000000);
    grant_default(&s);

    let err = s.client.try_pay(&s.merchant, &15_0000000).unwrap_err().unwrap();
    assert_eq!(err, Error::NeedsApproval);
    assert_eq!(TokenClient::new(&s.env, &s.token).balance(&s.merchant), 0);
}

#[test]
fn daily_cap_blocks_further_agent_payments() {
    let s = setup();
    fund(&s, 200_0000000);
    grant_default(&s);

    for _ in 0..10 {
        s.client.pay(&s.merchant, &10_0000000);
    }
    let err = s.client.try_pay(&s.merchant, &1).unwrap_err().unwrap();
    assert_eq!(err, Error::DailyCapExceeded);
    assert_eq!(s.client.get_budget().spent_today, 100_0000000);
}

#[test]
fn daily_spend_resets_on_the_next_utc_day() {
    let s = setup();
    fund(&s, 200_0000000);
    grant_default(&s);

    s.client.pay(&s.merchant, &10_0000000);
    assert_eq!(s.client.get_budget().spent_today, 10_0000000);

    s.env.ledger().with_mut(|li| {
        li.timestamp += DAY_SECS;
    });

    let budget = s.client.get_budget();
    assert_eq!(budget.spent_today, 0);
    assert_eq!(budget.remaining_today, 100_0000000);

    s.client.pay(&s.merchant, &10_0000000);
    assert_eq!(s.client.get_budget().spent_today, 10_0000000);
}

#[test]
fn expired_session_cannot_pay() {
    let s = setup();
    fund(&s, 50_0000000);
    grant_default(&s);

    s.env.ledger().with_mut(|li| {
        li.timestamp += 8 * DAY_SECS;
    });

    let err = s.client.try_pay(&s.merchant, &1_0000000).unwrap_err().unwrap();
    assert_eq!(err, Error::Expired);
}

#[test]
fn revoke_blocks_agent_immediately() {
    let s = setup();
    fund(&s, 50_0000000);
    grant_default(&s);
    s.client.pay(&s.merchant, &1_0000000);

    s.client.revoke();
    let err = s.client.try_pay(&s.merchant, &1_0000000).unwrap_err().unwrap();
    assert_eq!(err, Error::Revoked);
    assert!(!s.client.get_budget().active);
}

#[test]
fn over_limit_request_can_be_approved() {
    let s = setup();
    fund(&s, 50_0000000);
    grant_default(&s);

    let id = s.client.request_payment(&s.merchant, &25_0000000);
    assert_eq!(id, 1);
    let pending = s.client.get_pending();
    assert_eq!(pending.len(), 1);
    assert_eq!(pending.get(0).unwrap().amount, 25_0000000);

    s.client.approve(&id);
    assert_eq!(
        TokenClient::new(&s.env, &s.token).balance(&s.merchant),
        25_0000000
    );
    assert_eq!(s.client.get_pending().len(), 0);
    assert_eq!(
        s.client.get_request(&id).status,
        RequestStatus::Approved
    );
    assert_eq!(s.client.get_budget().spent_today, 25_0000000);
}

#[test]
fn owner_can_reject_pending_request() {
    let s = setup();
    fund(&s, 50_0000000);
    grant_default(&s);

    let id = s.client.request_payment(&s.merchant, &25_0000000);
    s.client.reject(&id);

    assert_eq!(TokenClient::new(&s.env, &s.token).balance(&s.merchant), 0);
    assert_eq!(s.client.get_pending().len(), 0);
    assert_eq!(
        s.client.get_request(&id).status,
        RequestStatus::Rejected
    );
}

#[test]
fn approve_fails_after_revoke() {
    let s = setup();
    fund(&s, 50_0000000);
    grant_default(&s);
    let id = s.client.request_payment(&s.merchant, &25_0000000);
    s.client.revoke();

    let err = s.client.try_approve(&id).unwrap_err().unwrap();
    assert_eq!(err, Error::Revoked);
}

#[test]
fn request_below_per_tx_max_is_rejected() {
    let s = setup();
    fund(&s, 50_0000000);
    grant_default(&s);

    let err = s
        .client
        .try_request_payment(&s.merchant, &5_0000000)
        .unwrap_err()
        .unwrap();
    assert_eq!(err, Error::InvalidAmount);
}

#[test]
fn owner_can_withdraw() {
    let s = setup();
    fund(&s, 40_0000000);
    s.client.withdraw(&s.owner, &15_0000000);
    assert_eq!(s.client.get_budget().balance, 25_0000000);
}

#[test]
fn cannot_grant_while_session_is_active() {
    let s = setup();
    grant_default(&s);
    let expiry = s.env.ledger().timestamp() + DAY_SECS;
    let err = s
        .client
        .try_grant(
            &s.agent,
            &pubkey(&s.env, &s.agent_signing),
            &50_0000000,
            &5_0000000,
            &expiry,
            &vec![&s.env, s.merchant.clone()],
        )
        .unwrap_err()
        .unwrap();
    assert_eq!(err, Error::SessionActive);
}

#[test]
fn can_regrant_after_revoke() {
    let s = setup();
    fund(&s, 20_0000000);
    grant_default(&s);
    s.client.revoke();
    grant_default(&s);
    s.client.pay(&s.merchant, &2_0000000);
    assert_eq!(
        TokenClient::new(&s.env, &s.token).balance(&s.merchant),
        2_0000000
    );
}

fn sign_payload(env: &Env, key: &SigningKey, payload: &BytesN<32>) -> BytesN<64> {
    let sig = key.sign(&payload.to_array());
    BytesN::from_array(env, &sig.to_bytes())
}

fn transfer_context(s: &Setup, to: &Address, amount: i128) -> Context {
    Context::Contract(ContractContext {
        contract: s.token.clone(),
        fn_name: Symbol::new(&s.env, "transfer"),
        args: vec![
            &s.env,
            s.leash.clone().into_val(&s.env),
            to.clone().into_val(&s.env),
            amount.into_val(&s.env),
        ],
    })
}

#[test]
fn check_auth_owner_signature_allows_any_context() {
    let s = setup();
    let payload = BytesN::from_array(&s.env, &[3u8; 32]);
    let signature = LeashSignature {
        role: 0,
        public_key: pubkey(&s.env, &s.owner_signing),
        signature: sign_payload(&s.env, &s.owner_signing, &payload),
    };
    let contexts = vec![&s.env, transfer_context(&s, &s.stranger, 99_0000000)];
    s.env
        .try_invoke_contract_check_auth::<Error>(&s.leash, &payload, signature.into_val(&s.env), &contexts)
        .unwrap();
}

#[test]
fn check_auth_agent_can_authorize_allowlisted_transfer() {
    let s = setup();
    grant_default(&s);
    let payload = BytesN::from_array(&s.env, &[4u8; 32]);
    let signature = LeashSignature {
        role: 1,
        public_key: pubkey(&s.env, &s.agent_signing),
        signature: sign_payload(&s.env, &s.agent_signing, &payload),
    };
    let contexts = vec![&s.env, transfer_context(&s, &s.merchant, 4_0000000)];
    s.env
        .try_invoke_contract_check_auth::<Error>(&s.leash, &payload, signature.into_val(&s.env), &contexts)
        .unwrap();
    assert_eq!(s.client.get_session().spent_today, 4_0000000);
}

#[test]
fn check_auth_agent_rejects_over_limit_and_unknown_recipient() {
    let s = setup();
    grant_default(&s);
    let payload = BytesN::from_array(&s.env, &[5u8; 32]);
    let signature = LeashSignature {
        role: 1,
        public_key: pubkey(&s.env, &s.agent_signing),
        signature: sign_payload(&s.env, &s.agent_signing, &payload),
    };

    let over = vec![&s.env, transfer_context(&s, &s.merchant, 15_0000000)];
    assert!(s
        .env
        .try_invoke_contract_check_auth::<Error>(&s.leash, &payload, signature.clone().into_val(&s.env), &over)
        .is_err());

    let stranger = vec![&s.env, transfer_context(&s, &s.stranger, 1_0000000)];
    assert!(s
        .env
        .try_invoke_contract_check_auth::<Error>(&s.leash, &payload, signature.into_val(&s.env), &stranger)
        .is_err());
}

#[test]
fn check_auth_rejects_bad_agent_signature() {
    let s = setup();
    grant_default(&s);
    let payload = BytesN::from_array(&s.env, &[6u8; 32]);
    let other = signing_key(1);
    let signature = LeashSignature {
        role: 1,
        public_key: pubkey(&s.env, &s.agent_signing),
        signature: sign_payload(&s.env, &other, &payload),
    };
    let contexts = vec![&s.env, transfer_context(&s, &s.merchant, 1_0000000)];
    assert!(s
        .env
        .try_invoke_contract_check_auth::<Error>(&s.leash, &payload, signature.into_val(&s.env), &contexts)
        .is_err());
}

#[test]
fn check_auth_agent_blocked_after_revoke() {
    let s = setup();
    grant_default(&s);
    s.client.revoke();
    let payload = BytesN::from_array(&s.env, &[8u8; 32]);
    let signature = LeashSignature {
        role: 1,
        public_key: pubkey(&s.env, &s.agent_signing),
        signature: sign_payload(&s.env, &s.agent_signing, &payload),
    };
    let contexts = vec![&s.env, transfer_context(&s, &s.merchant, 1_0000000)];
    assert!(s
        .env
        .try_invoke_contract_check_auth::<Error>(&s.leash, &payload, signature.into_val(&s.env), &contexts)
        .is_err());
}
