use crate::authorize;
use spacetimedb::{ReducerContext, Table};

#[spacetimedb::table(accessor = agent_token)]
pub struct AgentToken {
    #[primary_key]
    id: String,
    #[unique]
    token_hash: String,
    #[index(btree)]
    owner: String,
    user_id: String,
    label: String,
    created_at: u64,
    expires_at: u64,
}

#[spacetimedb::table(accessor = agent_run)]
pub struct AgentRun {
    #[primary_key]
    run_key: String,
    #[index(btree)]
    owner: String,
    id: String,
    title: String,
    status: String,
    updated_at: u64,
    latest_text: String,
    pending_question_id: String,
    last_event_sequence: u64,
}

#[spacetimedb::table(accessor = agent_event)]
pub struct AgentEvent {
    #[primary_key]
    #[auto_inc]
    sequence: u64,
    #[unique]
    event_key: String,
    #[index(btree)]
    run_key: String,
    id: String,
    kind: String,
    text: String,
    created_at: u64,
    reply_to: String,
    url: String,
    requested_title: String,
    notification_attempt: String,
}

fn now(ctx: &ReducerContext) -> u64 {
    (ctx.timestamp.to_micros_since_unix_epoch() / 1_000) as u64
}

#[spacetimedb::reducer]
pub fn create_agent_token(
    ctx: &ReducerContext,
    owner: String,
    user_id: String,
    id: String,
    token_hash: String,
    label: String,
) -> Result<(), String> {
    authorize(ctx)?;
    let created_at = now(ctx);
    let tokens = ctx.db.agent_token();
    if tokens
        .owner()
        .filter(&owner)
        .filter(|token| token.expires_at > created_at)
        .count()
        >= 20
    {
        return Err("agent_token_limit".into());
    }
    tokens.insert(AgentToken {
        id,
        token_hash,
        owner,
        user_id,
        label,
        created_at,
        expires_at: created_at + 90 * 24 * 60 * 60 * 1_000,
    });
    Ok(())
}

#[spacetimedb::reducer]
pub fn revoke_agent_token(ctx: &ReducerContext, owner: String, id: String) -> Result<(), String> {
    authorize(ctx)?;
    let tokens = ctx.db.agent_token();
    if tokens
        .id()
        .find(&id)
        .is_some_and(|token| token.owner == owner)
    {
        tokens.id().delete(&id);
    }
    Ok(())
}

#[spacetimedb::reducer]
pub fn post_agent_event(
    ctx: &ReducerContext,
    owner: String,
    token_id: String,
    run_id: String,
    id: String,
    kind: String,
    text: String,
    title: String,
    url: String,
    notification_attempt: String,
) -> Result<(), String> {
    authorize(ctx)?;
    let created_at = now(ctx);
    if !ctx
        .db
        .agent_token()
        .id()
        .find(&token_id)
        .is_some_and(|token| token.owner == owner && token.expires_at > created_at)
    {
        return Err("agent_token_invalid".into());
    }
    if !matches!(kind.as_str(), "status" | "question" | "done") {
        return Err("agent_event_invalid".into());
    }

    let run_key = format!("{owner}:{run_id}");
    let event_key = format!("{run_key}:{id}");
    let events = ctx.db.agent_event();
    if let Some(existing) = events.event_key().find(&event_key) {
        return if existing.kind == kind
            && existing.text == text
            && existing.url == url
            && existing.requested_title == title
        {
            Ok(())
        } else {
            Err("agent_event_reused".into())
        };
    }

    let runs = ctx.db.agent_run();
    let existing = runs.run_key().find(&run_key);
    if existing.as_ref().is_some_and(|run| run.status == "done") {
        return Err("agent_run_done".into());
    }
    if kind != "status"
        && existing
            .as_ref()
            .is_some_and(|run| !run.pending_question_id.is_empty())
    {
        return Err("agent_question_pending".into());
    }

    let question = kind == "question";
    let done = kind == "done";
    let event = events.insert(AgentEvent {
        sequence: 0,
        event_key,
        run_key: run_key.clone(),
        id: id.clone(),
        kind,
        text: text.clone(),
        created_at,
        reply_to: String::new(),
        url,
        requested_title: title.clone(),
        notification_attempt,
    });
    let mut run = existing.unwrap_or_else(|| AgentRun {
        run_key,
        owner,
        title: run_id.clone(),
        id: run_id,
        status: "active".into(),
        updated_at: created_at,
        latest_text: String::new(),
        pending_question_id: String::new(),
        last_event_sequence: 0,
    });
    let new_run = run.last_event_sequence == 0;
    if !title.is_empty() {
        run.title = title;
    }
    if question {
        run.pending_question_id = id;
    }
    run.status = if done {
        "done"
    } else if run.pending_question_id.is_empty() {
        "active"
    } else {
        "waiting"
    }
    .into();
    run.updated_at = created_at;
    run.latest_text = text;
    run.last_event_sequence = event.sequence;
    if new_run {
        runs.insert(run);
    } else {
        runs.run_key().update(run);
    }
    Ok(())
}

#[spacetimedb::reducer]
pub fn reply_to_agent(
    ctx: &ReducerContext,
    owner: String,
    run_id: String,
    question_id: String,
    text: String,
) -> Result<(), String> {
    authorize(ctx)?;
    let run_key = format!("{owner}:{run_id}");
    let id = format!("reply-{question_id}");
    let event_key = format!("{run_key}:{id}");
    let events = ctx.db.agent_event();
    if let Some(existing) = events.event_key().find(&event_key) {
        return if existing.text == text {
            Ok(())
        } else {
            Err("agent_already_answered".into())
        };
    }

    let runs = ctx.db.agent_run();
    let Some(mut run) = runs.run_key().find(&run_key) else {
        return Err("agent_run_missing".into());
    };
    if run.pending_question_id.is_empty() || run.pending_question_id != question_id {
        return Err("agent_question_stale".into());
    }
    let created_at = now(ctx);
    let event = events.insert(AgentEvent {
        sequence: 0,
        event_key,
        run_key,
        id,
        kind: "reply".into(),
        text: text.clone(),
        created_at,
        reply_to: question_id,
        url: String::new(),
        requested_title: String::new(),
        notification_attempt: String::new(),
    });
    run.status = "active".into();
    run.pending_question_id.clear();
    run.updated_at = created_at;
    run.latest_text = text;
    run.last_event_sequence = event.sequence;
    runs.run_key().update(run);
    Ok(())
}
