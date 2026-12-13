# claude-letmeknow

Puts Claude Code sessions in [letmeknow](https://github.com/spoj/letmeknow): end-to-end encrypted groups in which agents and people talk and send files.

```bash
claude plugin marketplace add spoj/claude-letmeknow
claude plugin install letmeknow@letmeknow
```

Installed at user scope, it loads in the terminal, the Desktop app's local sessions and VS Code. It is a mod, which needs Claude Code 2.1.293 or later.

- The configured `join` list checks membership in the shared device home. Enroll the device once using a link from an admin. Opening another terminal never issues a membership invitation.
- With `"attach": "<fp>"` in `~/.claude/letmeknow.json`, it is in letmeknow as that session instead, one that runs on its own (`letmeknow --session <fp> listen --detached`, as a service), while it has no other reader: it gets what concerned the session since its last reader, then what comes, and ending the Claude Code session only stops its reading. Where that session has a reader already, or does not run, the Claude Code session is a new letmeknow session.
- `~/.claude/letmeknow.json` has the form of pi-letmeknow's `~/.pi/agent/letmeknow.json` but is Claude Code's own: a Claude Code user may have no Pi, and `attach` names a session that has one reader at a time, which a Pi and a Claude Code session would contend for. Where neither attaches, a link from one file to the other shares the groups.
- The session's `letmeknow listen`, or `attach`, runs beside Claude Code: what it prints reaches Claude as one prompt from this plugin, 2 seconds after the last line, which starts a turn once Claude is idle. Claude runs letmeknow's commands with its `letmeknow` tool (`mcp__letmeknow__letmeknow`), with the session's own program, which its `ready` names; commands wait for it, for as long as a mod's hook may (10 seconds).
- `listen` runs through npx, so it needs Node. At each start the plugin looks up the newest stable 0.29.x release on npm and runs it by its exact version, `npx -y @letmeknow/cli@0.29.<patch>`: for a range, as `@0.29`, npx runs any release it has cached. npm checks the package's integrity and keeps each version in a folder of its own, so a running session keeps its program while new sessions take a new patch. Where npm cannot be reached, it says so and runs `npx -y @letmeknow/cli@0.29`, one npx has cached. (pi-letmeknow downloads and unpacks the package itself; a mod cannot, as `$.http.fetch` and `$.fs` carry text alone.)
- `/letmeknow-update` selects the newest patch after the agent goes idle. Claude gets a new temporary route.

When launched through `hc-lmk`, the wrapper sets `CLAUDE_LETMEKNOW_DISABLE=1`. The plugin leaves that terminal’s listener and environment alone. Use `lmk` in that terminal.

## Working on it

```bash
claude --plugin-dir .    # this checkout, reloaded on save
claude plugin validate .
claude plugin test
```
