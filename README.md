# herdr-omp-extras

extensions for [omp](https://github.com/can1357/oh-my-pi) and [herdr](https://herdr.dev).

- **subagents**: omp's subagents show under their agent in herdr's sidebar. `omp/extensions/herdr-subagents.ts`
- **quota bars**: quota left in omp's status line, `5h ███████░ 89% 3h6m · 7d ░░░░░░░░ 1% 1d16h`. `omp/extensions/quota-bars.ts`
- **ramgate**: heavy commands (builds, tests, docker) wait until there's free RAM, so they don't kill your agents. linux only. `bin/ramgate` + `omp/extensions/ramgate.ts`
- **lazy resume**: herdr tui plugin. saved agents resume when you open their tab, not all at once. `herdr-tui/lazy-resume/`

## install

```sh
cp omp/extensions/*.ts ~/.omp/agent/extensions/
install -m 755 bin/ramgate ~/.local/bin/ramgate
herdr plugin link herdr-tui/lazy-resume
```

in `~/.config/herdr/config.toml` (herdr tui only; the desktop app needs nothing):

```toml
[session]
resume_agents_on_restore = false  # for lazy resume

[ui.sidebar.agents]  # for subagents
rows = [
  ["state_icon", "machine", "workspace", "tab"],
  ["agent"],
  ["$sub1", { token = "$sub1k", dim = true }, "$sub1d"],
  ["$sub2", { token = "$sub2k", dim = true }, "$sub2d"],
  ["$sub3", { token = "$sub3k", dim = true }, "$sub3d"],
  ["$sub4", { token = "$sub4k", dim = true }, "$sub4d"],
  [{ token = "$submore", dim = true }],
]
```

## license

[MIT](LICENSE)
