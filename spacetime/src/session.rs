use crate::authorize;
use spacetimedb::{ReducerContext, Table};

#[spacetimedb::table(accessor = browser_session)]
pub struct BrowserSession {
    #[primary_key]
    token_hash: String,
    #[index(btree)]
    user_id: String,
    name: String,
    expires_at: u64,
}

#[spacetimedb::reducer]
pub fn create_browser_session(
    ctx: &ReducerContext,
    token_hash: String,
    user_id: String,
    name: String,
    expires_at: u64,
    previous_hash: String,
) -> Result<(), String> {
    authorize(ctx)?;
    let sessions = ctx.db.browser_session();
    if !previous_hash.is_empty() {
        sessions.token_hash().delete(&previous_hash);
    }
    let now = (ctx.timestamp.to_micros_since_unix_epoch() / 1_000) as u64;
    for session in sessions.user_id().filter(&user_id) {
        if session.expires_at <= now {
            sessions.token_hash().delete(&session.token_hash);
        }
    }
    sessions.insert(BrowserSession {
        token_hash,
        user_id,
        name,
        expires_at,
    });
    Ok(())
}

#[spacetimedb::reducer]
pub fn revoke_browser_session(ctx: &ReducerContext, token_hash: String) -> Result<(), String> {
    authorize(ctx)?;
    ctx.db.browser_session().token_hash().delete(&token_hash);
    Ok(())
}
