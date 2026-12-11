# content-fetch tests

This directory holds the test surface for the tab-context pipeline: what a page
becomes once Radius fetches it, and how that content reaches the agent prompt.

Run the suite from the repository root:

```sh
pnpm --dir radius test:content-fetch
```

The script runs the files listed in `radius/package.json` with the same
`tsx --tsconfig tsconfig.test.json --test` runner the other `test:*` scripts use.
Two files are excluded because they fail today:

- `phase-2/multi-tab-mention.test.ts`: "All open tabs" is not emitted for 2+ tabs.
- `prompt-builder/tab-context.test.ts`: `preparePiPrompt anchors side mode to attached internal Radius pages` expects a `[Side Mode]` section that `preparePiPrompt` does not emit.

## Layout

- `fixtures/<name>/` — captured site fixtures (`raw.html`, `golden.md`,
  `metadata.json`, optional `screenshot.png`). Read by `tools/replay-fixture.ts`
  and by the `extractors/` tests.
- `chat-fixtures/<name>/` — captured chat-input fixtures (`mentions.json`,
  `open-tabs.json`, `user-message.txt`, and a `prompt.txt` once
  `tools/snapshot-prompt.ts` has run). Read by the `prompt-builder/` tests.
- `tools/` — three TypeScript helpers, each documenting its own arguments at the
  top of the file: `bench.ts`, `replay-fixture.ts` and `snapshot-prompt.ts`.
- `extractors/`, `fetchers/`, `pdf/`, `cache/`, `integrations/`, `phase-1/`,
  `phase-2/`, `prompt-builder/`, `reader/`, `sources/`, `tool-allowlist/` — the
  slices the suite is organised by.

## Tools

Every helper runs through `tsx` with the test tsconfig, from the `radius/`
directory, because the pipeline modules import through the `@shared/*` and
`@main/*` path aliases a bare `node --experimental-strip-types` cannot resolve:

```sh
pnpm exec tsx --tsconfig tsconfig.test.json test/content-fetch/tools/replay-fixture.ts <name> [--write-golden] [--extractor=<name>]
pnpm exec tsx --tsconfig tsconfig.test.json test/content-fetch/tools/snapshot-prompt.ts <name>
pnpm exec tsx --tsconfig tsconfig.test.json test/content-fetch/tools/bench.ts <fixture|url>
```

`replay-fixture.ts` feeds a fixture's `raw.html` through the routed extractor, or
the one named with `--extractor`, and diffs the result against `golden.md`;
`--write-golden` rewrites the golden file instead. `snapshot-prompt.ts` runs
`preparePiPrompt` over an authored chat fixture and writes `prompt.txt`.
`bench.ts` times a fixture or a URL through the same path.

## Adding a new fixture

Capture the page into `fixtures/<name>/raw.html`, then create the golden file
from the current extractor output and read the diff:

```sh
pnpm exec tsx --tsconfig tsconfig.test.json test/content-fetch/tools/replay-fixture.ts <name> --write-golden
pnpm exec tsx --tsconfig tsconfig.test.json test/content-fetch/tools/replay-fixture.ts <name>
```

Edit `golden.md` to the output the extractor should produce, then the
`extractors/` tests hold it there.

## Adding a new chat fixture

Hand-author `chat-fixtures/<name>/mentions.json`, `open-tabs.json` and
`user-message.txt`, then write the prompt:

```sh
pnpm exec tsx --tsconfig tsconfig.test.json test/content-fetch/tools/snapshot-prompt.ts <name>
```

Compare two snapshots by diffing their `prompt.txt` files.
