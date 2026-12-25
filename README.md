# Blood Realtime

Resume ordered event streams in [Blood](https://blood-lang.org/) over SSE or WebSockets. The library keeps a bounded history in memory. Your app supplies authentication, a clock and snapshots.

## How recovery works

A viewer disconnects at revision 40. The log reaches 47 before they return.

- If revisions 41–47 are still available, replay them in order before live updates.
- If the viewer already has 47, wait for the next update.
- If any required revision is missing, send a snapshot with its matching cursor.

A cursor identifies a stream generation and revision, such as `7:40`. Authorize every join and resume. Give each rebuilt stream a fresh ID so old cursors trigger a snapshot. Use a separate latest-value feed for pointers and other replaceable state.

## Get started

Use Make, Git, curl, tar, shasum and Clang 16+ on [a supported platform](https://github.com/anomalyco/blood/tree/v0.0.23#readme). From this checkout, install the verified Blood 0.0.23 toolchain under `.tools/` and run the checks.

```sh
make setup
make verify
```

The [core package](src/package.blood) needs no dependencies or host capabilities. In this [tested example](examples/reconnect/reconnect_tests.blood), the log has evicted A but still contains everything the viewer missed.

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

## Demo

[Tandem](https://blood-tandem.vercel.app/) is a shared whiteboard built with Blood Realtime. Open it in two browser profiles to see edits and cursors sync. Anyone can edit the board, so use sample content. [View the source](https://github.com/kevinkliimask/tandem)

## Build an application

- [Integration guide](GUIDE.md) · Install the packages, [run the log server](GUIDE.md#run-the-server) and handle slow readers.
- [Browser SDK](client/) · Use native EventSource or WebSocket from TypeScript or JavaScript without runtime dependencies.
- [Examples](examples/) · Explore [typed feeds](examples/reconnect/delivery_tests.blood), [reconnection](examples/reconnect/resume_tests.blood) and [presence](examples/events/presence_tests.blood).

The API is experimental. See [testing](TESTING.md), [contributing](CONTRIBUTING.md) and the [MIT license](LICENSE).
