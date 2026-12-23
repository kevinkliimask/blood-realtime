# Blood Realtime

An experimental library for resuming live event streams in [Blood](https://blood-lang.org/).

[Get started](#get-started) · [Example](examples/reconnect/reconnect_tests.blood) · [Testing](TESTING.md) · [Contributing](CONTRIBUTING.md)

A build log disconnects at revision 40. When it reconnects, the build has reached 47. Can the server send just the missing lines, or does the viewer need fresh state?

The library keeps a bounded history in memory with no dependencies or host capabilities. It is pre-release. It supports typed local subscriptions. It does not serve HTTP.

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

test "a viewer at A recovers B through D after A is evicted" {
    let log = realtime.History.new(7, 3, 64)?
    let a = log.publish("A")?
    let _ = log.publish("B")?
    let _ = log.publish("C")?
    let d = log.publish("D")?

    let lines: Vec<str> = []
    let result = log.replay(.Some(a)) { cursor, line =>
        assert cursor.revision == lines.len() + 2
        lines.push(line.to_owned())
    }
    assert result == realtime.Recovery.Replay { first: 2, last: 4 }
    assert lines == ["B", "C", "D"]
    assert log.window().recover(.Some(d)) == realtime.Recovery.Live
}
```

`History.new(stream, capacity, max_payload_bytes)` bounds both the entry count and the UTF-8 bytes per payload. Both limits must be positive. The ring grows on demand and owns a copy of each accepted payload. Oversized entries fail without eviction or revision changes. After the last `u64` revision, start a new generation.

`replay` lends each payload to the callback for the duration of the visit. Use `.to_owned()` to keep it. Replaying does not consume history. The callback never runs for `Snapshot` or `Live`.

A stream identifies one generation of one channel. Revision zero means no events yet. The server retains every revision **after** the floor, up to and including the head.

For the build log above, a `Window` with floor 40 and head 47 gives these decisions.

| Last position | Decision | What the application should do |
| --- | --- | --- |
| 40 | `Replay` | Send revisions 41 through 47 in order. |
| 47 | `Live` | Wait for the next event. |
| 39, 48, a different stream or no cursor | `Snapshot` | Replace local state with a snapshot and its matching cursor. |

Authorize the viewer before recovery. A cursor only describes progress. Read the history bounds consistently and keep new publications ordered behind the replay. A gap inside the reported window invalidates it.

## Deliver typed events locally

The [two-tab example](examples/reconnect/delivery_tests.blood) opens a log and a progress feed on one `Hub`. The app chooses a channel and a fresh, strictly increasing nonzero stream ID at `open<T>`. Keep these handles local to their originating hub, and never reuse a generation across restarts. Each publish takes a typed feed and a value implementing `std.Json`. The size limit counts encoded JSON bytes.

Give one owner exclusive access to the hub. `join` starts at the current head. Each subscription tracks its own unread suffix in shared history. A successful publish confirms append. `poll` takes one event or returns `None` if caught up. Keep the last applied cursor on the client.

`close` is idempotent and removes just one subscription. Evicting unread data detaches that reader, so its next poll fails with `Closed`. The last close releases all reader state. The bounded history stays available until the application calls `retire`, which drops the entire generation.

## Development

- `make verify` checks source style, tests, ownership, types and lint.
- `make extended` adds optimized tests, memory guards and a seed sweep.
- `make bench` measures the recovery decision in isolation.

See [TESTING.md](TESTING.md) for what the checks cover and [AGENTS.md](AGENTS.md) for the agent workflow.

## License

[MIT](LICENSE) © 2026 Blood Realtime contributors
