# content-fetch tests

This directory holds the test surface for the Dia-parity tab-context pipeline.
See [`/Users/dev/projects/radius/.cursor/skills/tab-context-iteration/SKILL.md`](../../../../../.cursor/skills/tab-context-iteration/SKILL.md)
for the full iteration workflow. Drive everything from
`browser-shell/scripts/tab-context/`.

## Layout

- `fixtures/<name>/` — captured site fixtures (`raw.html`, `golden.md`,
  `metadata.json`, optional `screenshot.png`). Used by `replay-fixture.sh`
  and the `extractors/` tests.
- `chat-fixtures/<name>/` — captured chat-input fixtures
  (`mentions.json`, `open-tabs.json`, `user-message.txt`,
  `prompt.txt` after `snapshot-prompt.sh` runs).
  Used by `prompt-builder/` tests.
- `tools/` — TS helpers invoked by the script toolbox (record/replay
  fixtures, snapshot prompts, bench). Land in Phase 1+ as the
  underlying pipeline pieces are built.
- `phase-1/`, `phase-2/`, `extractors/`, `pdf/`, `cache/`,
  `prompt-builder/`, `tool-allowlist/`, `sources/` — slice
  directories matching the names accepted by `test.sh <slice>`.

## Adding a new fixture

```sh
scripts/tab-context/record-fixture.sh https://github.com/foo/bar/issues/42 github-issue
# Edit fixtures/github-issue/golden.md to the desired output (or run
# update-golden.sh once the extractor is in place).
scripts/tab-context/replay-fixture.sh github-issue
```

## Adding a new chat fixture

Hand-author `chat-fixtures/<name>/mentions.json`,
`chat-fixtures/<name>/open-tabs.json`, and
`chat-fixtures/<name>/user-message.txt`, then:

```sh
scripts/tab-context/snapshot-prompt.sh <name>
scripts/tab-context/diff-prompt.sh <name> <other>
```
