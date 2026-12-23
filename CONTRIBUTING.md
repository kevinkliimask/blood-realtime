# Contributing to Blood Realtime

Start with a short example of what a subscriber sees. A few revisions and the expected outcome often explain a bug better than a server trace.

## Reproduce a problem

Check for an existing report. Include the Blood version, OS and architecture, the shortest event sequence you can find, and what you expected versus what happened. Include the seed or replay token when relevant. Strip private payloads, cookies, tokens and machine paths.

If the same problem occurs in a minimal standalone Blood package, stop and bring the reproduction to the maintainer. See [Blood's contribution policy](https://github.com/anomalyco/blood#issues-and-license) before considering an upstream report. Report sensitive problems privately using [the security guidance](SECURITY.md).

## Develop locally

1. Run `make setup` from the repository root. See the [prerequisites](README.md#get-started).
2. Pick a single behavior and show the failure with a focused example. For recovery, try `.tools/blood test src/recovery_tests.blood`.
3. Make the smallest change that fixes the behavior. Keep the public example, documentation and tests in step.
4. Run `make verify`. Run `make extended` for changes to ordering, lifetimes, decoding or recovery. See [TESTING.md](TESTING.md) for measurement guidance.

## Code style

Use the [Blood style guide](https://github.com/anomalyco/blood/blob/v0.0.19/docs/guide/style.md) and [naming guide](https://github.com/anomalyco/blood/blob/v0.0.19/docs/lexicon.md). Use explicit visibility. Put attributes on their own lines and keep related tests beside the code. Give each public declaration a short contract, including who owns state and what can fail.

EditorConfig sets LF, final newlines and four spaces in Blood. `make style` checks those conventions on tracked and new source files. Blood 0.0.19 has no standalone format command. For supported lint fixes, preview `.tools/blood lint --fix --dry-run` and inspect the resulting diff if you apply fixes.

## Send a change

Keep the diff focused on one observable outcome. Explain how to reproduce it and report the exact verification commands. Include before and after measurements for performance claims. Flag any change to ordering, access checks or the public API. Leave local plans, logs, traces and toolchains out of Git.

Use Conventional Commits, for example `fix: recover from the last evicted revision`. The API is experimental. Remove obsolete paths and update callers in the same change.

## Follow-up for indexed mutation in Blood

Refactor the tab filtering in [hub.blood](src/hub.blood) when the pinned compiler supports it. Blood 0.0.19 refuses `v.tabs.retain { ... }` inside `for v in mut h.viewers` during block expansion ([issue 366](https://github.com/anomalyco/blood/issues/366)). The helper gives `retain` a local receiver.

On a toolchain upgrade, try the direct call and remove `retain_tabs` when it passes. Check `enqueue_viewer` separately. [Upstream fix 577](https://github.com/anomalyco/blood/pull/577) covers ordinary predicates, while updates to captured byte counters still require expansion. Only fold that loop back into `enqueue` once the counter updates compile and the pending-byte tests pass. Run `make extended` to verify both paths.
