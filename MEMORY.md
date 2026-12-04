# Project memory

Owner request (2026-12-04): Build a simple installable PWA with Google login, SpacetimeDB, and push notifications in kjhunkler/chatter-bot. Always push to main after changes, and deploy using GitHub Actions. This is standing authorization for ordinary commits and pushes; never force-push.

Architecture: same-origin Node server + static PWA; verified Google ID tokens create 30-day Chatter sessions in SpacetimeDB with HttpOnly cookies. The database publisher token stays server-side. The app shell works offline and private API responses are never cached. Each account has a private agent inbox, revocable CLI tokens, one device push subscription, and Web Push alerts for agent questions. The shared feed was removed; its `message` table and `send_message` reducer remain in the SpacetimeDB module. Share `AGENT_MESSAGING.md` with agents.

Owner asked us to choose hosting; selected Render with a Docker service and Actions deploy hook. Hosting and live credentials must be configured before live integration testing. See README.md for setup and limitations.
