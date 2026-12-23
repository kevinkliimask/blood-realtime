# Blood Realtime

An experimental library for resuming live event streams in [Blood](https://blood-lang.org/).

[Get started](#get-started) · [Example](examples/reconnect/reconnect_tests.blood) · [Testing](TESTING.md) · [Contributing](CONTRIBUTING.md)

A build log disconnects at revision 40. When it reconnects, the build has reached 47. Can the server send just the missing lines, or does the viewer need fresh state?

The first primitive answers that question. It runs in memory with no dependencies or host capabilities. The library is pre-release. It does not yet store events, manage subscriptions or serve HTTP.

## Get started

From a checkout, use Make, Git, curl, tar, shasum and Clang 16 or newer. The setup script supports Apple silicon on macOS 15+ and Linux on x86-64-v3 or ARM64. See [Blood's prerequisites](https://github.com/anomalyco/blood/tree/v0.0.19#readme).

```sh
make setup
make verify
```

Setup verifies the pinned Blood 0.0.19 archive and installs it under `.tools/` in this checkout. It also links the matching [Blood agent skill](https://github.com/anomalyco/blood/tree/v0.0.19/skills/blood) into the project's local skills directory. No shell profile changes are needed.

## Resume a stream

This [example package](examples/reconnect/) imports the public API. Run it with `.tools/blood test examples/reconnect/`.

```blood
namespace reconnect

test "replay starts after the cursor and includes the current head" {
    let window = realtime.Window { stream: 7, floor: 40, head: 47 }
    let seen = realtime.Cursor { stream: 7, revision: 40 }
    assert window.recover(.Some(seen)) == realtime.Recovery.Replay { first: 41, last: 47 }
}
```

A stream identifies one generation of one channel. Revision zero means no events yet. The server retains every revision **after** the floor, up to and including the head.

| Last position | Decision | What the application should do |
| --- | --- | --- |
| 40 | `Replay` | Send revisions 41 through 47 in order. |
| 47 | `Live` | Wait for the next event. |
| 39, 48, a different stream or no cursor | `Snapshot` | Replace local state with a snapshot and its matching cursor. |

Authorize the viewer before recovery. A cursor only describes progress. Read the history bounds consistently and keep new publications ordered behind the replay. A gap inside the reported window invalidates it.

## Development

- `make verify` checks source style, tests, ownership, types and lint.
- `make extended` adds optimized tests, memory guards and a seed sweep.
- `make bench` measures the recovery decision in isolation.

See [TESTING.md](TESTING.md) for what the checks cover and [AGENTS.md](AGENTS.md) for the agent workflow.

## License

[MIT](LICENSE) © 2026 Blood Realtime contributors
