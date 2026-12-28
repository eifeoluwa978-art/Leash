//! Leash is a Soroban smart account.
//!
//! The owner funds the contract with a SEP-41 token and grants an agent key a
//! session: daily cap, per-payment max, recipient allowlist, and expiry.
//! The agent can pay allowlisted recipients inside those limits. A payment
//! above the per-payment max becomes a pending request the owner approves or
//! rejects. The owner can revoke the session immediately.
//!
//! Authorization has two paths that share the same policy:
//! - `pay` / `request_payment`: the agent's classic account signs (`require_auth`).
//! - `__check_auth`: the agent (or owner) key signs a Soroban auth entry so this
//!   contract can authorize a token `transfer` itself. That is the delegated
//!   smart-account path used when a caller pulls funds with `require_auth` on
//!   this contract address.

#![no_std]

use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contracterror, contractevent, contractimpl, contracttype,
    crypto::Hash,
    symbol_short,
    token, Address, BytesN, Env, Symbol, TryFromVal, Vec,
};

const DAY_SECS: u64 = 86_400;
const TRANSFER_FN: Symbol = symbol_short!("transfer");
const INSTANCE_TTL_THRESHOLD: u32 = 17_280;
const INSTANCE_TTL_EXTEND: u32 = 120_960;

#[contract]
pub struct Leash;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Session {
    pub agent: Address,
    pub agent_key: BytesN<32>,
    pub daily_cap: i128,
    pub per_tx_max: i128,
    pub expiry: u64,
    pub revoked: bool,
    pub spent_today: i128,
    pub day: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum RequestStatus {
    Pending,
    Approved,
    Rejected,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentRequest {
    pub id: u64,
    pub to: Address,
    pub amount: i128,
    pub status: RequestStatus,
    pub created_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Budget {
    pub balance: i128,
    pub daily_cap: i128,
    pub spent_today: i128,
    pub remaining_today: i128,
    pub per_tx_max: i128,
    pub expiry: u64,
    pub revoked: bool,
    pub active: bool,
}

/// Signature payload accepted by `__check_auth`.
/// `role` is 0 for the owner key and 1 for the agent session key.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LeashSignature {
    pub role: u32,
    pub public_key: BytesN<32>,
    pub signature: BytesN<64>,
}

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Owner,
    OwnerKey,
    Token,
    Session,
    Allowlist,
    NextRequestId,
    Request(u64),
    PendingIds,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotInitialized = 1,
    InvalidAmount = 2,
    NoSession = 3,
    Revoked = 4,
    Expired = 5,
    NotAllowlisted = 6,
    DailyCapExceeded = 7,
    NeedsApproval = 8,
    RequestNotFound = 9,
    RequestNotPending = 10,
    BadSignature = 11,
    PolicyViolation = 12,
    SessionActive = 13,
    InvalidLimits = 14,
    UnknownRole = 15,
}

#[contractevent]
pub struct Funded {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Withdrawn {
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Granted {
    #[topic]
    pub agent: Address,
    pub daily_cap: i128,
    pub per_tx_max: i128,
    pub expiry: u64,
}

#[contractevent]
pub struct Revoked {
    #[topic]
    pub agent: Address,
}

#[contractevent]
pub struct Paid {
    #[topic]
    pub to: Address,
    pub amount: i128,
    pub spent_today: i128,
}

#[contractevent]
pub struct Requested {
    #[topic]
    pub id: u64,
    pub to: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Approved {
    #[topic]
    pub id: u64,
    pub to: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Rejected {
    #[topic]
    pub id: u64,
}

fn bump(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_EXTEND);
}

fn owner(env: &Env) -> Result<Address, Error> {
    env.storage()
        .instance()
        .get(&DataKey::Owner)
        .ok_or(Error::NotInitialized)
}

fn token_addr(env: &Env) -> Result<Address, Error> {
    env.storage()
        .instance()
        .get(&DataKey::Token)
        .ok_or(Error::NotInitialized)
}

fn read_session(env: &Env) -> Result<Session, Error> {
    env.storage()
        .instance()
        .get(&DataKey::Session)
        .ok_or(Error::NoSession)
}

fn write_session(env: &Env, session: &Session) {
    env.storage().instance().set(&DataKey::Session, session);
}

fn allowlist(env: &Env) -> Vec<Address> {
    env.storage()
        .instance()
        .get(&DataKey::Allowlist)
        .unwrap_or_else(|| Vec::new(env))
}

fn is_allowlisted(env: &Env, to: &Address) -> bool {
    let list = allowlist(env);
    for addr in list.iter() {
        if &addr == to {
            return true;
        }
    }
    false
}

fn current_day(env: &Env) -> u64 {
    env.ledger().timestamp() / DAY_SECS
}

fn refresh_day(env: &Env, session: &mut Session) {
    let day = current_day(env);
    if session.day != day {
        session.day = day;
        session.spent_today = 0;
    }
}

fn require_active(env: &Env, session: &Session) -> Result<(), Error> {
    if session.revoked {
        return Err(Error::Revoked);
    }
    if env.ledger().timestamp() >= session.expiry {
        return Err(Error::Expired);
    }
    Ok(())
}

fn require_positive(amount: i128) -> Result<(), Error> {
    if amount <= 0 {
        Err(Error::InvalidAmount)
    } else {
        Ok(())
    }
}

/// Shared spend checks for an agent payment that does not need owner approval.
fn check_agent_spend(env: &Env, session: &mut Session, to: &Address, amount: i128) -> Result<(), Error> {
    require_positive(amount)?;
    require_active(env, session)?;
    if !is_allowlisted(env, to) {
        return Err(Error::NotAllowlisted);
    }
    if amount > session.per_tx_max {
        return Err(Error::NeedsApproval);
    }
    refresh_day(env, session);
    let next = session
        .spent_today
        .checked_add(amount)
        .ok_or(Error::InvalidAmount)?;
    if next > session.daily_cap {
        return Err(Error::DailyCapExceeded);
    }
    session.spent_today = next;
    Ok(())
}

fn transfer_out(env: &Env, to: &Address, amount: i128) -> Result<(), Error> {
    let token_id = token_addr(env)?;
    let from = env.current_contract_address();
    token::TokenClient::new(env, &token_id).transfer(&from, to, &amount);
    Ok(())
}

fn pending_ids(env: &Env) -> Vec<u64> {
    env.storage()
        .instance()
        .get(&DataKey::PendingIds)
        .unwrap_or_else(|| Vec::new(env))
}

fn set_pending_ids(env: &Env, ids: &Vec<u64>) {
    env.storage().instance().set(&DataKey::PendingIds, ids);
}

fn remove_pending(env: &Env, id: u64) {
    let ids = pending_ids(env);
    let mut next = Vec::new(env);
    for existing in ids.iter() {
        if existing != id {
            next.push_back(existing);
        }
    }
    set_pending_ids(env, &next);
}

#[contractimpl]
impl Leash {
    pub fn __constructor(env: Env, owner: Address, owner_key: BytesN<32>, token: Address) {
        env.storage().instance().set(&DataKey::Owner, &owner);
        env.storage().instance().set(&DataKey::OwnerKey, &owner_key);
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage().instance().set(&DataKey::NextRequestId, &1u64);
        bump(&env);
    }

    /// Pull `amount` of the configured token from `from` into this wallet.
    pub fn deposit(env: Env, from: Address, amount: i128) -> Result<(), Error> {
        require_positive(amount)?;
        from.require_auth();
        let token_id = token_addr(&env)?;
        let wallet = env.current_contract_address();
        token::TokenClient::new(&env, &token_id).transfer(&from, &wallet, &amount);
        bump(&env);
        Funded { from, amount }.publish(&env);
        Ok(())
    }

    /// Owner withdraws tokens out of the wallet. Allowed even with no session.
    pub fn withdraw(env: Env, to: Address, amount: i128) -> Result<(), Error> {
        require_positive(amount)?;
        owner(&env)?.require_auth();
        transfer_out(&env, &to, amount)?;
        bump(&env);
        Withdrawn { to, amount }.publish(&env);
        Ok(())
    }

    /// Grant (or replace a revoked/expired) agent session.
    pub fn grant(
        env: Env,
        agent: Address,
        agent_key: BytesN<32>,
        daily_cap: i128,
        per_tx_max: i128,
        expiry: u64,
        recipients: Vec<Address>,
    ) -> Result<(), Error> {
        owner(&env)?.require_auth();
        if daily_cap <= 0 || per_tx_max <= 0 || per_tx_max > daily_cap {
            return Err(Error::InvalidLimits);
        }
        if expiry <= env.ledger().timestamp() {
            return Err(Error::Expired);
        }
        if recipients.is_empty() {
            return Err(Error::NotAllowlisted);
        }
        if let Ok(existing) = read_session(&env) {
            let still_active = !existing.revoked && env.ledger().timestamp() < existing.expiry;
            if still_active {
                return Err(Error::SessionActive);
            }
        }
        let session = Session {
            agent: agent.clone(),
            agent_key,
            daily_cap,
            per_tx_max,
            expiry,
            revoked: false,
            spent_today: 0,
            day: current_day(&env),
        };
        write_session(&env, &session);
        env.storage().instance().set(&DataKey::Allowlist, &recipients);
        bump(&env);
        Granted {
            agent,
            daily_cap,
            per_tx_max,
            expiry,
        }
        .publish(&env);
        Ok(())
    }

    /// Instantly revoke the current agent session. Pending requests stay pending
    /// until the owner rejects them; they cannot be approved after revoke.
    pub fn revoke(env: Env) -> Result<(), Error> {
        owner(&env)?.require_auth();
        let mut session = read_session(&env)?;
        session.revoked = true;
        write_session(&env, &session);
        bump(&env);
        Revoked {
            agent: session.agent,
        }
        .publish(&env);
        Ok(())
    }

    /// Replace the recipient allowlist. Owner only.
    pub fn set_allowlist(env: Env, recipients: Vec<Address>) -> Result<(), Error> {
        owner(&env)?.require_auth();
        if recipients.is_empty() {
            return Err(Error::NotAllowlisted);
        }
        env.storage().instance().set(&DataKey::Allowlist, &recipients);
        bump(&env);
        Ok(())
    }

    /// Agent pays an allowlisted recipient within the per-payment max and daily cap.
    pub fn pay(env: Env, to: Address, amount: i128) -> Result<(), Error> {
        let mut session = read_session(&env)?;
        session.agent.require_auth();
        check_agent_spend(&env, &mut session, &to, amount)?;
        transfer_out(&env, &to, amount)?;
        write_session(&env, &session);
        bump(&env);
        Paid {
            to,
            amount,
            spent_today: session.spent_today,
        }
        .publish(&env);
        Ok(())
    }

    /// Agent opens a pending request for a payment above `per_tx_max`.
    /// The recipient must still be allowlisted. Funds do not move until approval.
    pub fn request_payment(env: Env, to: Address, amount: i128) -> Result<u64, Error> {
        require_positive(amount)?;
        let session = read_session(&env)?;
        session.agent.require_auth();
        require_active(&env, &session)?;
        if !is_allowlisted(&env, &to) {
            return Err(Error::NotAllowlisted);
        }
        if amount <= session.per_tx_max {
            return Err(Error::InvalidAmount);
        }
        let id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::NextRequestId)
            .unwrap_or(1);
        let request = PaymentRequest {
            id,
            to: to.clone(),
            amount,
            status: RequestStatus::Pending,
            created_at: env.ledger().timestamp(),
        };
        env.storage().instance().set(&DataKey::Request(id), &request);
        env.storage()
            .instance()
            .set(&DataKey::NextRequestId, &(id + 1));
        let mut ids = pending_ids(&env);
        ids.push_back(id);
        set_pending_ids(&env, &ids);
        bump(&env);
        Requested { id, to, amount }.publish(&env);
        Ok(id)
    }

    /// Owner approves a pending request. Counts against the daily cap.
    pub fn approve(env: Env, id: u64) -> Result<(), Error> {
        owner(&env)?.require_auth();
        let mut session = read_session(&env)?;
        require_active(&env, &session)?;
        let mut request: PaymentRequest = env
            .storage()
            .instance()
            .get(&DataKey::Request(id))
            .ok_or(Error::RequestNotFound)?;
        if request.status != RequestStatus::Pending {
            return Err(Error::RequestNotPending);
        }
        if !is_allowlisted(&env, &request.to) {
            return Err(Error::NotAllowlisted);
        }
        refresh_day(&env, &mut session);
        let next = session
            .spent_today
            .checked_add(request.amount)
            .ok_or(Error::InvalidAmount)?;
        if next > session.daily_cap {
            return Err(Error::DailyCapExceeded);
        }
        transfer_out(&env, &request.to, request.amount)?;
        session.spent_today = next;
        write_session(&env, &session);
        request.status = RequestStatus::Approved;
        env.storage().instance().set(&DataKey::Request(id), &request);
        remove_pending(&env, id);
        bump(&env);
        Approved {
            id,
            to: request.to,
            amount: request.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Owner rejects a pending request. No funds move.
    pub fn reject(env: Env, id: u64) -> Result<(), Error> {
        owner(&env)?.require_auth();
        let mut request: PaymentRequest = env
            .storage()
            .instance()
            .get(&DataKey::Request(id))
            .ok_or(Error::RequestNotFound)?;
        if request.status != RequestStatus::Pending {
            return Err(Error::RequestNotPending);
        }
        request.status = RequestStatus::Rejected;
        env.storage().instance().set(&DataKey::Request(id), &request);
        remove_pending(&env, id);
        bump(&env);
        Rejected { id }.publish(&env);
        Ok(())
    }

    pub fn get_owner(env: Env) -> Result<Address, Error> {
        owner(&env)
    }

    pub fn get_token(env: Env) -> Result<Address, Error> {
        token_addr(&env)
    }

    pub fn get_session(env: Env) -> Result<Session, Error> {
        let mut session = read_session(&env)?;
        refresh_day(&env, &mut session);
        Ok(session)
    }

    pub fn get_allowlist(env: Env) -> Vec<Address> {
        allowlist(&env)
    }

    pub fn get_request(env: Env, id: u64) -> Result<PaymentRequest, Error> {
        env.storage()
            .instance()
            .get(&DataKey::Request(id))
            .ok_or(Error::RequestNotFound)
    }

    pub fn get_pending(env: Env) -> Vec<PaymentRequest> {
        let ids = pending_ids(&env);
        let mut out = Vec::new(&env);
        for id in ids.iter() {
            if let Some(request) = env
                .storage()
                .instance()
                .get::<_, PaymentRequest>(&DataKey::Request(id))
            {
                out.push_back(request);
            }
        }
        out
    }

    pub fn get_budget(env: Env) -> Result<Budget, Error> {
        let token_id = token_addr(&env)?;
        let balance =
            token::TokenClient::new(&env, &token_id).balance(&env.current_contract_address());
        match read_session(&env) {
            Ok(mut session) => {
                refresh_day(&env, &mut session);
                let active = !session.revoked && env.ledger().timestamp() < session.expiry;
                let remaining = if session.daily_cap > session.spent_today {
                    session.daily_cap - session.spent_today
                } else {
                    0
                };
                Ok(Budget {
                    balance,
                    daily_cap: session.daily_cap,
                    spent_today: session.spent_today,
                    remaining_today: remaining,
                    per_tx_max: session.per_tx_max,
                    expiry: session.expiry,
                    revoked: session.revoked,
                    active,
                })
            }
            Err(_) => Ok(Budget {
                balance,
                daily_cap: 0,
                spent_today: 0,
                remaining_today: 0,
                per_tx_max: 0,
                expiry: 0,
                revoked: true,
                active: false,
            }),
        }
    }
}

fn verify_sig(env: &Env, payload: &Hash<32>, key: &BytesN<32>, signature: &BytesN<64>) {
    env.crypto()
        .ed25519_verify(key, &payload.clone().into(), signature);
}

fn agent_context_ok(
    env: &Env,
    context: &Context,
    wallet: &Address,
    token_id: &Address,
    session: &mut Session,
) -> Result<(), Error> {
    let contract_context = match context {
        Context::Contract(c) => c,
        Context::CreateContractHostFn(_) | Context::CreateContractWithCtorHostFn(_) => {
            return Err(Error::PolicyViolation);
        }
    };

    // The agent may authorize this contract's own `pay` entry if a caller ever
    // routes it through require_auth on the wallet. Direct `pay` uses the
    // agent's classic account instead.
    if &contract_context.contract == wallet {
        if contract_context.fn_name != symbol_short!("pay") {
            return Err(Error::PolicyViolation);
        }
        let to = Address::try_from_val(env, &contract_context.args.get(0).ok_or(Error::PolicyViolation)?)
            .map_err(|_| Error::PolicyViolation)?;
        let amount = i128::try_from_val(env, &contract_context.args.get(1).ok_or(Error::PolicyViolation)?)
            .map_err(|_| Error::PolicyViolation)?;
        return check_agent_spend(env, session, &to, amount);
    }

    if &contract_context.contract != token_id || contract_context.fn_name != TRANSFER_FN {
        return Err(Error::PolicyViolation);
    }
    let from = Address::try_from_val(env, &contract_context.args.get(0).ok_or(Error::PolicyViolation)?)
        .map_err(|_| Error::PolicyViolation)?;
    if &from != wallet {
        return Err(Error::PolicyViolation);
    }
    // `to` may be an Address. Muxed destinations are rejected for the agent path.
    let to = Address::try_from_val(env, &contract_context.args.get(1).ok_or(Error::PolicyViolation)?)
        .map_err(|_| Error::PolicyViolation)?;
    let amount = i128::try_from_val(env, &contract_context.args.get(2).ok_or(Error::PolicyViolation)?)
        .map_err(|_| Error::PolicyViolation)?;
    check_agent_spend(env, session, &to, amount)
}

#[contractimpl]
impl CustomAccountInterface for Leash {
    type Signature = LeashSignature;
    type Error = Error;

    #[allow(non_snake_case)]
    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signature: LeashSignature,
        auth_contexts: Vec<Context>,
    ) -> Result<(), Error> {
        let owner_key: BytesN<32> = env
            .storage()
            .instance()
            .get(&DataKey::OwnerKey)
            .ok_or(Error::NotInitialized)?;

        if signature.role == 0 {
            if signature.public_key != owner_key {
                return Err(Error::BadSignature);
            }
            verify_sig(&env, &signature_payload, &owner_key, &signature.signature);
            return Ok(());
        }

        if signature.role != 1 {
            return Err(Error::UnknownRole);
        }

        let mut session = read_session(&env)?;
        require_active(&env, &session)?;
        if signature.public_key != session.agent_key {
            return Err(Error::BadSignature);
        }
        verify_sig(
            &env,
            &signature_payload,
            &session.agent_key,
            &signature.signature,
        );

        let wallet = env.current_contract_address();
        let token_id = token_addr(&env)?;
        if auth_contexts.is_empty() {
            return Err(Error::PolicyViolation);
        }
        for context in auth_contexts.iter() {
            agent_context_ok(&env, &context, &wallet, &token_id, &mut session)?;
        }
        write_session(&env, &session);
        bump(&env);
        Ok(())
    }
}

mod test;
