# Project memory

Owner request (2026-12-04): Build a simple installable PWA with Google login, SpacetimeDB, and push notifications in kjhunkler/chatter-bot. Always push to main after changes, and deploy using GitHub Actions. This is standing authorization for ordinary commits and pushes; never force-push.

Architecture: same-origin Node server + static PWA; Google ID tokens verified server-side; private SpacetimeDB tables accessed with the publisher identity token; Web Push subscriptions stored in SpacetimeDB. Authentication tokens stay in browser memory. App shell works offline; private data is never cached. Starter supports one push device per account and manual self-test pushes, not automatic notifications on messages. Feed polls every ten seconds.

Owner asked us to choose hosting; selected Render with a Docker service and Actions deploy hook. Hosting and live credentials must be configured before live integration testing. See README.md for setup and limitations.
