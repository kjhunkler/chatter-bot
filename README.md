# Chatter

A PWA with a private inbox for your CLI agents, Google sign-in, Web Push, and a separate shared message feed. Node 24 serves the API and app. The shell works offline. Agent runs and conversations require a connection.

## Connect an agent in VS Code

Share [the agent messaging instructions](AGENT_MESSAGING.md) with any agent that needs to reach you.

1. Sign in to [Chatter](https://chatter-bot-t4di.onrender.com/). On the phone that should receive alerts, open **Settings** and enable notifications. On iPhone or iPad, add Chatter to your Home Screen first and enable notifications from the installed app.
2. In **Settings**, create a CLI token with a label for the computer or workspace, such as `VS Code desktop`. Copy the token when it appears.
3. In a terminal in this repository, run `npm link` once, then run `chatter pair` and paste the token into its prompt. You can also run `node bin/chatter.js pair` and use `node bin/chatter.js` in place of `chatter` in the examples. For a different deployment, use `chatter pair --url http://localhost:3000` or pass its HTTPS origin.

Give your agent a run ID it can reuse for that task. The CLI works from the VS Code terminal or from any agent that can invoke terminal commands.

```text
chatter status --run checkout-review --title "Checkout review" "Tests passed. Reviewing the diff."
chatter ask --run checkout-review --wait "Keep the old route for one release?"
chatter done --run checkout-review --link https://github.com/example/repo/pull/42 "Review complete"
```

A question appears in **Agent inbox** and attempts a push to your subscribed device. The push opens the run. Reply from the phone, and `ask --wait` prints your answer to stdout for the agent to read. It times out after 15 minutes by default. To resume waiting after a timeout or restart, use `chatter wait --run <id> --question <uuid>` with the question ID the CLI printed. `--timeout` takes seconds. Use a new run ID for the next task. Status updates and completion summaries stay in the inbox.

Pairing uses a 90-day, revocable CLI token for your private runs. It is saved in your OS user profile. For unattended workflows, provide `CHATTER_TOKEN` through the runner’s secret store and optionally set `CHATTER_URL`. Revoke a lost token in **Settings**. `chatter unpair` removes its local copy. Phone replies are text for the agent to read and do not grant terminal permissions. Only the latest device subscribed to each account receives push notifications.

## Local setup

1. `npm ci` and copy `.env.example` to `.env`.
2. Create a **Web application** OAuth client in Google Cloud. Configure the consent screen and test users if the app is in testing. Add `http://localhost:3000` and your production HTTPS origin to **Authorized JavaScript origins**. Set `GOOGLE_CLIENT_ID` (a public identifier). The server verifies Google ID tokens and creates a 30-day Chatter session in that browser or installed PWA. No Google client secret is needed.
3. Install the SpacetimeDB 2.x CLI and Rust with target `wasm32-unknown-unknown`. From `spacetime/`, run `spacetime publish --server maincloud YOUR_DATABASE`. Set the database name and server URL in `.env`. Set `SPACETIMEDB_TOKEN` to the JWT for the **same identity that initially published the module** (obtain it with your CLI login/token tooling). Never expose this token to the browser. The init reducer records that identity; all reducers reject other senders. All tables are private; SQL reads require the database owner token. The module pins the Rust SDK to 2.17.0.
4. Run `npx web-push generate-vapid-keys`. Put both keys in `.env` and set `VAPID_SUBJECT` to a real `mailto:` contact. Preserve these keys between deployments.
5. `npm start`; open localhost:3000. `npm run check && npm test` validates the Node app. `cargo build --locked --release --target wasm32-unknown-unknown --manifest-path spacetime/Cargo.toml` validates the database module.

## Deploy through GitHub Actions

The supplied hosting option is Render. `render.yaml` specifies a paid Starter Blueprint. For testing, you can also create a free Docker web service pointing to this repo, as the current Chatter deployment does. Configure the environment variables above and disable automatic deploys so Actions controls releases. Add the service's secret deploy hook URL as the GitHub **production environment** secret `DEPLOY_HOOK_URL`. Main pushes run Node tests, compile the database module, build the Docker image, then invoke the deploy hook. The hook queues a deployment. Verify completion in Render.

Publish the database module before deploying the Node server. The bridge adds private run, event, and CLI token tables to the existing database. Apply the compatible module update without clearing data. The workflow compiles the module, while schema publishing is a separate step. The Node service can also run on any Docker host with a matching deploy step.

## Test the real integrations

- Sign in with a configured Google test account; post a message and reload. A second account should see the shared feed.
- Enable notifications, then click **Send a test push**. This makes a server-to-push-service request, not a local-only notification. Subscriptions persist in SpacetimeDB. There is one subscription per account; enabling another device replaces it.
- Test background delivery with the app minimized. HTTPS is required outside localhost. On iOS/iPadOS 16.4+, install to the Home Screen first. Browser/device policies may still affect delivery.
- Turn notifications off to remove the stored subscription. Signing out ends the current Chatter session. Browser notification permission is managed separately.
- Install the PWA and reopen offline: the shell loads; private API responses and Google credentials are never stored in the service-worker cache.
- Create a CLI token, post a status, and run `chatter ask --wait`. Reply from the Agent inbox on your phone and confirm the waiting command prints the answer. In **Settings**, revoke the token and verify CLI requests stop working.

## Plan and boundaries

Chatter stores browser sessions in SpacetimeDB and sends an HttpOnly session cookie. Sessions last 30 days from sign-in. Sign in again after expiry or if you clear site data. Agent inboxes are account-scoped and the separate conversation feed is shared. Questions are durable and push delivery is best-effort. The bridge uses polling and per-process rate limits and supports one push subscription per account.

Live Google login, database persistence, and remote push require external account configuration and cannot be verified with placeholder credentials. Never commit `.env`, database tokens, deploy hooks, or VAPID private keys.

See `MEMORY.md` and `AGENTS.md` for the owner's standing instruction to validate, commit, and push changes to main.
