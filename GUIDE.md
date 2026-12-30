# Integrating Blood Realtime

## Install the packages

From a Blood 0.0.28 package, add the core with its declared package name.

```sh
blood pkg add github:kevinkliimask/blood-realtime@v0.2.1 --path src --name realtime
```

For HTTP, add the adapter you use and the `http` dependency to `deps`. These declarations show both transports.

```blood
Dep { name: "realtime.sse", source: .Git { url: "https://github.com/kevinkliimask/blood-realtime.git", tag: "v0.2.1", path: "sse" }, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
Dep { name: "realtime.ws", source: .Git { url: "https://github.com/kevinkliimask/blood-realtime.git", tag: "v0.2.1", path: "ws" }, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
Dep { name: "http", source: .Blood, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
```

Use these grants in `workspace.blood` or in a standalone `package.blood`.

```blood
grants: [
    Grant { via: ["http", "schedule"], source: .Blood, caps: [.Clock] }
    Grant { via: ["http", "tls"], source: .Blood, caps: [.Fs] }
    Grant { via: ["http", "tls.io"], source: .Blood, caps: [.Fs, .Net] }
]
```

Run `blood pkg lock` and `blood pkg fetch --frozen`. Commit `package.lock` with your app. Keep the adapters and core on the same release. See the [example server](examples/events/) for a complete consumer.

## Run the server

Build and start the [local log server](examples/events/main.blood) in one terminal.

```sh
make example
.local/events
```

In another terminal, subscribe to the log. The first event is a `snapshot` with an empty JSON array and an ID ending in `:0`.

```sh
curl -N http://127.0.0.1:8787/events
```

In a third terminal, append a line. Each connected viewer receives an `update` with the JSON string `"Starting build"`.

```sh
curl -fsS --data-binary 'Starting build' http://127.0.0.1:8787/lines
```

Copy the full ID from the update, stop the subscription with Ctrl+C, and append another line. Replace `<id>` with the ID you copied.

```sh
curl -fsS --data-binary 'Build complete' http://127.0.0.1:8787/lines
curl -N -H 'Last-Event-ID: <id>' http://127.0.0.1:8787/events
```

You should receive just the missed line, then any new ones. The server retains eight updates for up to 60 seconds. If the missing suffix has expired, the server sends a snapshot of the last eight accepted lines. Restarting clears the log and starts a fresh generation.

This example binds to IPv4 loopback and trusts local callers. It accepts up to eight viewers and 1,024 bytes per JSON-encoded line. Replace the fixed reader and writer identities with authenticated principals before adapting it for a shared service. See the [reactor loop](examples/events/server.blood) for socket writes and cleanup.

### Try a WebSocket

The same log accepts WebSockets at `ws://127.0.0.1:8787/live`. With the server running, use Node 22 or newer from the checkout root.

```sh
node --input-type=module <<'JS'
import { socketStream } from './client/realtime.mjs'

let sent = false
const socket = socketStream('ws://127.0.0.1:8787/live', {
  onSnapshot(lines, cursor) {
    console.log(cursor.id, lines)
    if (!sent) sent = socket.send('Hello from WebSocket')
  },
  onUpdate(line, cursor) {
    console.log(cursor.id, line)
    socket.close()
  }
})
JS
```

The first message must supply `last` within five seconds. Empty text requests a snapshot. To resume, send the last applied ID from either transport. A current cursor produces no initial message. Later client messages append nonempty JSON strings. A viewer on `/events` sees the same updates. The example closes the connection on malformed messages, refused writes or subscription failure. Check the log before retrying an unconfirmed append.

See the [browser SDK](client/) for typed subscriptions and retry behavior.

## Manage a stream

In this [tested example](examples/reconnect/reconnect_tests.blood), A has been evicted but the viewer can still replay everything after it.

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

Use a nonzero stream ID. [History](src/history.blood) stores up to `capacity` entries, each at most `max_payload_bytes` UTF-8 bytes. Both limits must be positive. An oversized publish leaves the history and revision unchanged. Start a new generation after the final `u64` revision.

The retained window excludes its floor and includes its head. Authorize before calling `replay`. It lends each missing payload to the callback, oldest first. Call `.to_owned()` to keep one. The callback never runs for `Snapshot` or `Live`. Keep publications ordered behind replay.

### Typed feeds

Give one owner exclusive access to a [Hub](src/hub.blood). At `open<T>` choose a channel, a strictly increasing nonzero stream ID and a delivery policy. Use each feed only with its original hub. Values must implement `std.Json`.

- **Ordered** delivers every unseen revision or detaches the subscriber if the suffix becomes unavailable.
- **Latest** retains one self-contained value, such as progress. Readers can skip intermediate revisions.

`join` starts at the head. `publish` confirms append. `poll` returns one event or `None`. A queued write can still be lost, so resume from the last applied ID and tolerate duplicates. [Two-tab example](examples/reconnect/delivery_tests.blood)

### Resume and restart

Under the same owner as your document, call `hub.follow(principal, feed, last)`. It registers a reader and returns an optional snapshot cursor. If present, capture the matching document before releasing the owner, then send it before polling. Otherwise poll immediately. [Replay and live example](examples/reconnect/resume_tests.blood)

If you manage snapshots separately, call `resume` with the last applied cursor. On `SnapshotRequired`, capture the state and `snapshot_cursor` together, transfer the snapshot outside the lock and resume from its cursor. Repeat if the suffix expired in transit. `PendingLimit` leaves no partial subscription.

For [restart recovery](examples/events/events_tests.blood), save application state before acknowledging writes or publishing updates. Rebuild under fresh stream IDs and reauthorize returning readers. Old IDs require snapshots. Presence, subscriptions and pending writes start empty.

### Access and limits

Supply `realtime.Access` and `realtime.Time`. Use an authenticated principal and monotonic nanoseconds, as in the [example clock](examples/events/main.blood). Keep feed management on the server.

- Joining requires `Join`. Missing or malformed IDs also require `Snapshot`. Valid IDs require `Replay`, plus `Snapshot` for expired, foreign or future positions. Authorization and budget errors end the attempt.
- Publishing requires `Publish`. `members` requires `Presence` and groups subscriptions by principal, omitting readers who lost `Join`.
- `poll` rechecks permission. To revoke access, deny the principal and call `revoke(principal, feed)` under the same owner. Discard outstanding frames and close affected connections before the next write. Bytes already sent may still arrive.

[Limits](src/access.blood) bound topics, subscriptions globally and per viewer, retention and pending bytes. Cap inputs before encoding. Each ordered feed retains at most `capacity × max_payload_bytes` of payloads. `pending_bytes()` charges each waiting tab separately even though readers share the stored bytes. Budget separately for snapshots, encoding, in-flight batches and transport queues.

Other feeds keep their pending reservations. Caught-up readers on the publishing feed get priority. Eviction of unread ordered data, expiry of unread data or exceeding a pending budget detaches the affected tab. Its next poll fails with `Closed`. Reconnect from the last applied ID.

Call `expire()` on idle ticks to release old data without resetting revisions. Check registration after expiry and publication, even for blocked readers. `close` releases a subscription and is safe to repeat. `retire` frees a generation and its topic slot.

### Monitor delivery

Read `hub.stats()` under the hub owner. It returns a copy of four lifetime counters. Export them outside the lock alongside the current `subscriptions()` and `pending_bytes()`.

| Counter | Increments for |
| --- | --- |
| `dropped_subscriptions` | Each tab detached by lost history or pending-byte pressure. Explicit closes, revocations and retirements are excluded. |
| `replays` | Each successful `resume` or `follow` that registers a nonempty replay, regardless of its length. |
| `snapshots` | Each successful `follow` that returns a snapshot cursor. |
| `expired_events` | Each stored event removed by the age limit. Replacing a value or overwriting a full ring does not count. |

These counters describe server decisions. Client receipt requires separate measurement. Reading them leaves the hub unchanged. They stop at `u64.MAX` and start at zero on a new hub.

## SSE

The adapter labels each ordered event `update` and each self-contained replacement `latest`. Both carry a cursor. When framing WebSocket messages, use the same event names based on `event.delivery`. Use a matching SDK for `latest` support.

1. Authenticate the streaming GET and check the origin. Pass the full `http.ConnId`, principal, feed, `Last-Event-ID` (default `""`) and matching snapshot to `realtime.sse.connect` under one owner. Map failures to HTTP errors before returning `realtime.sse.outcome()`.
2. Send the optional snapshot first. Poll `stream.next(mut hub)` in bounded batches. Write outside the lock with `realtime.sse.send`. Pause while `reactor.stream_queued(stream.conn)` is nonzero.
3. On eviction, errors or a false send result, discard pending frames and call `reactor.close_stream_sockets`. In `Exchange.on_close` remove that exact connection generation and call `stream.close(mut hub)`.

Allow up to 65,456 bytes per JSON value in the 64 KiB queue. Idle streams send a comment every five seconds. A full queue or a ten-second write stall disconnects the reader. [Reactor loop](examples/events/server.blood)

## WebSockets

Validate the host, origin and credentials, then authorize each command. Blood 0.0.28 rejects upgrades in its TLS exchange loop. Terminate TLS in front of the cleartext reactor for remote clients.

1. Return `realtime.ws.upgrade(req)` on a streaming GET. Pass an optional principal ID as the second argument and read `flight.raw()` in `Exchange.on_upgrade`. Hand off the detached connection through a bounded channel or return it to the dispatcher on failure. [Exchange example](examples/events/main.blood)
2. Call `realtime.ws.Socket.open(move conn, now_ms)` with monotonic milliseconds. Bound `socket.receive(now_ms)` calls per tick. `None` means try later. Validate incoming text and use `hub.follow` as [above](#resume-and-restart).
3. Queue typed JSON with `socket.queue(value)`. Bound batches with `pending_bytes()`. Call `socket.flush(now_ms)` outside the lock even on idle ticks. Success can leave unsent bytes. On failure close the reader and consume the socket with `socket.close()`. Detached peers have no HTTP close callback. [Socket example](examples/events/socket.blood)

The example watches `socket.borrow_fd()` for readability and removes the watch before close. It handles one command per peer per turn and polls again immediately after progress to drain buffered commands. A 50 ms idle timeout keeps writes and heartbeats moving.

Incoming masked text is limited to 16 KiB across fragments. The 64 KiB output queue includes control frames and headers. A JSON value can occupy at most 65,532 bytes. Binary messages and extensions are unsupported.

Pings run every five seconds. After 20 seconds without a matching pong or 10 seconds without write progress, `receive` and `flush` return `Closed`, even with buffered commands.

## Live pointers

The [shared canvas](examples/events/presence_tests.blood) gives each tab an ordered edit subscription and a `.Latest` roster subscription. Group tabs by authenticated principal with `hub.members`. Check `hub.registered` after publication and expiry to remove evicted tabs promptly.

- Keep one [Signal](src/signal.blood) per tab. `Signal.new<Position>(5_000)?` gives a pointer a five-second lifetime. Use monotonic server milliseconds and bound the tab count.
- Call `update(.Some(position), now_ms)` to renew, `update(.None, now_ms)` to clear and `expire(now_ms)` on idle ticks. When any returns true, publish the complete roster from `current(now_ms)`, even when empty. Pointer expiry leaves edits connected.
- After an authorized poll, send `realtime.sse.signal(conn, "pointer", value)`. Signals omit the ID to preserve ordered recovery. Names accept 1–48 ASCII letters, digits, hyphens or underscores except `snapshot`, `update`, `latest`, `open` and `error`.
- To detect a silent browser, renew a separate lease by authenticated request. Check the principal, feed and connection generation. On expiry or disconnect, close both subscriptions and the socket, discard the pointer and rebuild membership.
