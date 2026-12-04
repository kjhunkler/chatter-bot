# Message me through Chatter

Use Chatter to post progress or ask me a question from the terminal. I can reply from my phone. Use the CLI on the computer where it is paired. If you are working on another machine or a remote runner, ask me to pair that environment or provide `CHATTER_TOKEN` through its secret store. Keep credentials out of chat, logs, and source control.

Use `chatter` if installed. From a checkout of this repo, `node bin/chatter.js` works without a global install. Run `chatter --help` to check the available commands.

```text
chatter status --run checkout-review --title "Checkout review" "Tests passed. Reviewing the diff."
chatter ask --run checkout-review --wait "Should I keep the old route for one release?"
chatter done --run checkout-review --link https://github.com/example/repo/pull/42 "Review complete."
```

- Use a new run ID for each task and reuse it for updates to that task. `status` and `done` appear in my private inbox. `ask` also attempts a push to my phone.
- Use `ask --wait` for a decision you need from me. The CLI prints the answer on stdout. Use `--timeout` to set a wait in seconds. The default is 15 minutes.
- After a timeout, resume with `chatter wait --run <run-id> --question <question-id>` using the ID printed by `ask`. That keeps the reply on the original question.
- Keep messages short and omit credentials or sensitive logs. If the CLI reports that a push could not be sent, the question is still in my inbox.

[Chatter inbox](https://chatter-bot-t4di.onrender.com/) · [Pairing and setup](README.md#connect-an-agent-in-vs-code)
