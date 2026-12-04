use spacetimedb::{Identity, ReducerContext, Table};
mod agent;
mod session;
#[spacetimedb::table(accessor = administrator)]
pub struct Administrator { #[primary_key] identity: Identity }
#[spacetimedb::table(accessor = message)]
pub struct Message { #[primary_key] #[auto_inc] id: u64, user_id: String, name: String, text: String, created_at: String }
#[spacetimedb::table(accessor = push_subscription)]
pub struct PushSubscription { #[primary_key] user_id: String, subscription: String }
#[spacetimedb::reducer(init)]
pub fn init(ctx: &ReducerContext) { ctx.db.administrator().insert(Administrator { identity: ctx.sender() }); }
fn authorize(ctx: &ReducerContext) -> Result<(), String> {
    if ctx.db.administrator().identity().find(ctx.sender()).is_none() { return Err("Only the trusted backend may call this reducer".into()); } Ok(())
}
#[spacetimedb::reducer]
pub fn send_message(ctx: &ReducerContext, user_id: String, name: String, text: String, created_at: String) -> Result<(), String> {
    authorize(ctx)?;
    if text.trim().is_empty() || text.chars().count() > 1000 { return Err("Invalid message".into()); }
    ctx.db.message().insert(Message { id: 0, user_id, name, text, created_at }); Ok(())
}
#[spacetimedb::reducer]
pub fn save_subscription(ctx: &ReducerContext, user_id: String, subscription: String) -> Result<(), String> {
    authorize(ctx)?;
    ctx.db.push_subscription().user_id().delete(&user_id);
    ctx.db.push_subscription().insert(PushSubscription { user_id, subscription }); Ok(())
}
#[spacetimedb::reducer]
pub fn remove_subscription(ctx: &ReducerContext, user_id: String) -> Result<(), String> {
    authorize(ctx)?; ctx.db.push_subscription().user_id().delete(user_id); Ok(())
}
