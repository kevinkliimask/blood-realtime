# Blood Realtime

This is an embeddable Blood library for resuming ordered event streams. Read [README.md](README.md) for the current contract and [TESTING.md](TESTING.md) for test selection. Keep the public repository independent of private planning notes and local apps.

## Get oriented

- Run `make setup` once. Read `.agents/skills/blood/SKILL.md` before editing Blood. The verified release includes offline examples, references, `std.sig` and `pkg.sig` beside it. Use [the versioned skill](https://github.com/anomalyco/blood/blob/v0.0.19/skills/blood/SKILL.md) if inspecting before setup.
- Use `.tools/blood guide list`, `.tools/blood guide testing`, `.tools/blood guide effects`, `.tools/blood map src/ --sig` and `.tools/blood show --docs realtime.Window.recover`. Check actual signatures before inventing helpers.
- [workspace.blood](workspace.blood) owns the toolchain pin, members and grants. [src/package.blood](src/package.blood) exports the capability-free core. Keep HTTP in [sse/](sse/) and use [examples/](examples/) for separate consumers. Keep clocks, randomness and storage outside the pure decision logic.

## Work one behavior at a time

1. Read the task, inspect `git status --short`, and state the observable acceptance condition. Respect existing work. Use the private plan only when supplied in the session.
2. Run the smallest relevant test. For a bug, reproduce it first. During edits use `.tools/blood test -k 'retained suffix'` or a sibling test file. Zero selected tests is a failure.
3. Keep the change complete and small. Use explicit `pub` and `priv`, narrow `needs`, typed `fails`, and replaceable layers. Keep the namespace flat inside a package. Replace obsolete paths. Avoid speculative interfaces.
4. Update examples and docs with the behavior. Run `make verify` once at the end and `make extended` for risky changes. Build any new executables. Check the diff, report commands and remaining uncertainty, and follow the requested commit policy.
5. For a repeatable agent mistake, prefer an existing Blood lint or a type constraint. If neither catches it, add a narrowly scoped check with a failing example and a valid control. Avoid broad regex rewrites or suppressing warnings. Keep CI and the local command identical.

## Delivery invariants

- An application authorizes each join and resume independently of a cursor. Scope a stream to one generation of one channel. Do not reuse IDs after resets.
- Preserve per-stream ordering across replay and live delivery. Never cover a gap by advancing a cursor. Bound history and pending work. Treat queue acceptance and client receipt as separate observations.
- State clearly what happens when a subscriber lags or leaves. No unbounded tasks, hidden global state or silent loss of ordered data. Test observable outcomes with deterministic clocks and inputs.

## Stop on a Blood issue

If a compiler, runtime, standard library or tool defect is suspected, **stop feature work immediately and notify the user**. Preserve the command, version, OS, expected result, actual diagnostic and smallest available example outside Git. Distinguish invalid project code from a tool defect using the pinned docs. Do not code around a suspected defect, change pins, patch the compiler, open reports or send PRs without direction. Blood currently [welcomes issues and declines outside PRs](https://github.com/anomalyco/blood#issues-and-license).

Never run database migrations. Keep plans, credentials, benchmark results, generated stores and agent logs outside source control. Use Conventional Commits without attribution trailers. Do not publish, push or message maintainers unless asked.
