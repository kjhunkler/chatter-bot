# Chatter

A small PWA with Google sign-in, a shared SpacetimeDB message feed, and Web Push self-tests. Node 24 serves both API and app. The feed polls every 10 seconds; the shell works offline, but reading and writing messages requires a connection.

## Local setup

1. `npm ci` and copy `.env.example` to `.env`.
2. Create a **Web application** OAuth client in Google Cloud. Configure the consent screen and test users if the app is in testing. Add `http://localhost:3000` and your production HTTPS origin to **Authorized JavaScript origins**. Set `GOOGLE_CLIENT_ID` (a public identifier). No Google client secret is needed: the server verifies Google ID tokens and their audience. Sign-in expires with the token; sign in again when prompted.
3. Install the SpacetimeDB 2.x CLI and Rust with target `wasm32-unknown-unknown`. From `spacetime/`, run `spacetime publish --server maincloud YOUR_DATABASE`. Set the database name and server URL in `.env`. Set `SPACETIMEDB_TOKEN` to the JWT for the **same identity that initially published the module** (obtain it with your CLI login/token tooling). Never expose this token to the browser. The init reducer records that identity; all reducers reject other senders. All tables are private; SQL reads require the database owner token. The module pins the Rust SDK to 2.17.0.
4. Run `npx web-push generate-vapid-keys`. Put both keys in `.env` and set `VAPID_SUBJECT` to a real `mailto:` contact. Preserve these keys between deployments.
5. `npm start`; open localhost:3000. `npm run check && npm test` validates the Node app. `cargo build --locked --release --target wasm32-unknown-unknown --manifest-path spacetime/Cargo.toml` validates the database module.

## Deploy through GitHub Actions

The supplied hosting option is Render (requires a Render account and a paid Starter service; nothing has been purchased). Create a Blueprint from `render.yaml`, or create a Docker web service pointing to this repo. Configure the environment variables above and disable automatic deploys so Actions controls releases. Add the service's secret deploy hook URL as the GitHub **production environment** secret `DEPLOY_HOOK_URL`. Main pushes run Node tests, compile the database module, build the Docker image, then invoke the deploy hook. The hook queues a deployment; verify completion in Render. Without the secret the workflow explicitly fails the deploy step.

Publish the database module once before enabling the app. Database schema deployment is intentionally manual in this starter; the workflow compiles it but does not migrate an existing production database. Subsequent schema updates need a compatibility review and explicit publish. The Node service can also run on any Docker host; replace the deploy step to match that provider. GitHub Pages alone cannot run this backend.

## Test the real integrations

- Sign in with a configured Google test account; post a message and reload. A second account should see the shared feed.
- Enable notifications, then click **Send a test push**. This makes a server-to-push-service request, not a local-only notification. Subscriptions persist in SpacetimeDB. There is one subscription per account; enabling another device replaces it.
- Test background delivery with the app minimized. HTTPS is required outside localhost. On iOS/iPadOS 16.4+, install to the Home Screen first. Browser/device policies may still affect delivery.
- Turn notifications off to remove the stored subscription. Sign-out clears the browser token but does not revoke notification permission.
- Install the PWA and reopen offline: the shell loads; private API responses and Google credentials are never stored in the service-worker cache.

## Plan and boundaries

This is a test foundation: shared feed, memory-only Google tokens, owner-only database access through the backend, installable shell, and manual self-test pushes. There is no automatic message fan-out, per-room authorization, durable push queue, or offline message outbox. Add those after validating sign-in and delivery on target devices. Before larger usage, replace full-table polling with bounded queries or authenticated realtime subscriptions, add per-user quotas and session handling, and introduce multiple-device subscription management. Rate limits currently use per-process memory. Avoid trusting forwarded IP headers unless proxy topology is explicitly configured.

Live Google login, database persistence, and remote push require external account configuration and cannot be verified with placeholder credentials. Never commit `.env`, database tokens, deploy hooks, or VAPID private keys.

See `MEMORY.md` and `AGENTS.md` for the owner's standing instruction to validate, commit, and push changes to main.
