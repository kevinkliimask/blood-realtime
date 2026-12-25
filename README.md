# Blood Realtime

An experimental library for resuming live event streams in [Blood](https://blood-lang.org/).

[Get started](#get-started) · [Run the server](#run-the-server) · [Browser client](#apply-ordered-events-in-a-browser) · [Testing](TESTING.md) · [Contributing](CONTRIBUTING.md)

**[Try Tandem](https://blood-tandem.vercel.app/)**, a shared whiteboard built with Blood Realtime. Open it in two browser profiles to see live cursors and edit the same note. Anyone can edit the public board, so use sample content only. [Explore the source](https://github.com/kevinkliimask/tandem).

A build log disconnects at revision 40. When it reconnects, the build has reached 47. Can the server send just the missing lines, or does the viewer need fresh state?

The [core package](src/package.blood) keeps bounded history and delivers typed events in memory. It has no external dependencies or host capabilities. The optional [SSE](sse/) and [WebSocket](ws/) adapters share a resume cursor and work with a Blood HTTP reactor. The application supplies the clock, authentication, access policy and snapshots.

Each feed has its own revision sequence. For example, a shared board can replay ordered edits from `7:40` while a separate feed replaces its pointer positions. Moving a pointer never advances the edit cursor. If the board is rebuilt under a new stream ID, the old cursor requires a snapshot even when the revision numbers match.

## Get started

From a checkout, use Make, Git, curl, tar, shasum and Clang 16 or newer. The setup script supports Apple silicon on macOS 15+ and Linux on x86-64-v3 or ARM64 (glibc 2.27+). See [Blood's prerequisites](https://github.com/anomalyco/blood/tree/v0.0.23#readme).

```sh
make setup
make verify
```

Setup verifies and installs Blood 0.0.23 under `.tools/`, links its [agent skill](https://github.com/anomalyco/blood/tree/v0.0.23/skills/blood) locally and fetches the HTTP dependencies pinned in [package.lock](package.lock). No shell profile changes are needed.

When upgrading an existing checkout, move the previous `.tools/` directory aside before running `make setup`. Blood now stores workspace builds in the user cache and ignores the old `.blood/` directory.

## Use from another project

Use `https://github.com/kevinkliimask/blood-realtime.git` and pin the same full Git commit for each package. See [Tandem’s manifest](https://github.com/kevinkliimask/tandem/blob/main/server/package.blood) for the core and WebSocket dependencies.

To try the core from a separate directory, set `repo` to an absolute path to this checkout after setup. Run the following in a new, empty directory outside any Blood workspace.

```sh
repo=/absolute/path/to/blood-realtime
blood="$repo/.tools/blood"
rev=$(git -C "$repo" rev-parse HEAD)
cat > package.blood <<EOF
Package {
    name: "reconnect"
    toolchain: "0.0.23"
    deps: [
        Dep { name: "realtime", source: .Git { url: "file://$repo", rev: "$rev", path: "src" }, caps: [] }
    ]
    caps: []
}
EOF
cp "$repo/examples/reconnect/reconnect_tests.blood" .
"$blood" pkg lock
"$blood" pkg fetch --frozen
"$blood" test
```

This copies only the example test. Blood fetches the library from Git. Keep the generated `package.lock` with the application. For a shared project, replace the local Git URL with a repository URL accessible to all builders.

For HTTP, use the [events manifest](examples/events/package.blood) as a starting point. Add the same Git source to each realtime dependency with paths `src`, `sse` and `ws` for `realtime`, `realtime.sse` and `realtime.ws`. Omit unused adapters. Keep the HTTP dependency, adapter capabilities and [transitive grants](workspace.blood). Put grants in the application manifest when there is no workspace. For local testing only, set `BLOOD_PKG_ALLOW_LOCAL=1` for the adapter's dependency on its sibling Git package. Run `make consumer` in this checkout to test both standalone examples.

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

Standalone `History` is a storage primitive. Authorize the viewer before recovery. A cursor only describes progress. Read the history bounds consistently and keep new publications ordered behind the replay. A gap inside the reported window invalidates it.

## Deliver typed events locally

The [two-tab example](examples/reconnect/delivery_tests.blood) opens a log and a progress feed on one `Hub`. The app chooses a channel, a fresh strictly increasing nonzero stream ID and a delivery policy at `open<T>`. Keep handles local to their originating hub, and never reuse a generation across restarts. Each publish takes a typed feed and a value implementing `std.Json`.

| Policy | Use for | When a viewer falls behind |
| --- | --- | --- |
| `.Ordered` | Log lines and incremental changes | Deliver every unseen revision in order or detach the tab if the complete suffix is unavailable. |
| `.Latest` | Self-contained values such as build progress | Keep only the newest value. A viewer can skip intermediate revisions within the same generation. |

Give one owner exclusive access to the hub. `join` starts at the current head for either policy. A successful publish confirms append. `poll` takes one event or returns `None` if caught up. Keep the last applied cursor on the client. A disconnect can leave the sender unsure what arrived, so the client must tolerate duplicates.

### Recover without losing live events

The [reconnect example](examples/reconnect/resume_tests.blood) resumes at 40 while the head is 47. Revision 48 arrives before the first poll. The viewer receives 41 through 48 in order.

1. Pass the last applied cursor to `resume`. The hub captures the head and registers the tab in one operation. An ordered tab reads the full retained suffix before later publications. If the suffix cannot fit, `PendingLimit` leaves no partial subscription.
2. On first load or `SnapshotRequired`, capture the application state and `snapshot_cursor` together under the same owner. Release the owner before sending or applying the snapshot.
3. Resume from that exact cursor. If the suffix expired during transfer, obtain another snapshot. A foreign generation or future revision also requires a fresh snapshot.

The hub stores pending work as positions in shared history. It preserves other feeds' reservations and allocates new bytes to caught-up tabs on the publishing feed first. Evicting unread ordered data, expiring an unread value or exceeding a pending-byte budget detaches that tab. Its next poll fails with `Closed` even if the publisher never sends another event. Stop delivery and reconnect from the last applied cursor.

`close` removes one subscription and is safe to repeat. The last close releases all reader state. History expires by age and count. Call `retire` to drop the entire generation and free its topic slot.

### Recover after a server restart

The hub lives in memory. An application that needs restart recovery must save its own state before confirming a command or sending the corresponding update. Give records and links stable application IDs independent of stream IDs.

On startup, reserve fresh stream IDs before accepting readers. The [restored log example](examples/events/events_tests.blood) rebuilds a small log by publishing its saved lines in order into a new hub. Reauthorize returning readers and pass their previous IDs to `connect`. Even if the revision number matches, an ID from the old generation gets a replacement snapshot. Send that snapshot before later updates. Subscriptions, pending writes and presence start empty.

### Access and limits

Supply `realtime.Access` and `realtime.Time` to hub operations. `Time.now_ns()` must return monotonic nanoseconds. The [server example](examples/events/main.blood) provides a `Monotonic` layer backed by `std.sys.Clock.now()`. This keeps clock access in the application. Standalone history and recovery need neither service. Pass the authenticated principal from your application. Keep hub management operations such as opening feeds and revoking access on the server. The [example policy](examples/reconnect/delivery_tests.blood) separates a publish-only worker from viewers of two channels.

- `join` requires `Join`. Resuming from a cursor requires both `Join` and `Replay`. Capturing a snapshot cursor requires `Snapshot`. Publishing requires `Publish`. A denied request fails with `Denied` before the hub looks up the feed.
- `hub.members(principal, feed)` requires a separate `Presence` grant. Check policies that allow every action except `Publish` before exposing a roster. Each result contains a reader's `principal` and the number of registered `subscriptions` on this feed generation. The hub expires stale work first and omits principals who no longer have `Join` permission.
- `poll` checks the principal and current read permissions. When a viewer loses access, update the policy and call `revoke(principal, feed)` under the same owner to detach every affected tab immediately. Already delivered values remain with their recipients.
- [Limits](src/access.blood) bound active topics, subscriptions globally and per viewer, retained entries per feed, payload bytes, maximum age and outstanding bytes. All limits must be positive. `pending_bytes()` charges encoded JSON once per waiting tab even though history holds one copy. Size checks happen after encoding, so cap untrusted inputs before decoding or constructing an event.
- Opening a feed at capacity returns `TopicLimit`. Registering too many tabs returns `SubscriptionLimit`.
- The hub expires payloads at `max_age_ns` using monotonic time on join, resume, publish and poll. Call `expire()` on idle ticks to release old data without traffic. Expiry preserves the revision counter.

Budget retained payloads separately from client output. An ordered feed holds at most `capacity × max_payload_bytes` encoded bytes. A latest-value feed holds at most one payload. Multiply by the number of feeds using each policy. Reader positions share those bytes. The budget excludes container storage, temporary encoding buffers, application snapshots, in-flight batches and HTTP queues. For example, eight viewers can each have a 64 KiB SSE queue even when the hub reports zero pending bytes.

## Stream updates over HTTP

See the [server](examples/events/main.blood), [HTTP dependencies](examples/events/package.blood) and [grants](workspace.blood). The core requires no HTTP capabilities.

1. Authenticate a streaming GET and check its origin. Keep credentials in a same-origin session cookie. Pass the full `http.ConnId`, principal, feed, `Last-Event-ID` (default `""`) and a snapshot of the same head to `realtime.sse.connect` under one owner. Map failures to HTTP errors before returning `realtime.sse.outcome()`.
2. Send the optional snapshot first. Poll `stream.next(mut hub)` in bounded batches. Write outside the lock with `realtime.sse.send`. Pause that reader while `reactor.stream_queued(stream.conn)` is nonzero. A queued frame can still be lost.
3. Call `hub.expire()` on idle ticks. Check `stream.registered(hub)` after expiry and publication, even for blocked readers. On eviction, error or a false send result, discard pending frames and call `reactor.close_stream_sockets`. In `Exchange.on_close`, remove that exact connection generation and call `stream.close(mut hub)`.
4. To revoke access, deny the principal and call `hub.revoke(principal, feed)` under the same owner. Drop outstanding frames and close all affected connections before the next write. Bytes already handed to the network may still arrive.

Both transports use [hub.follow](src/follow.blood). A missing or malformed ID requires `Join` and `Snapshot`. A valid ID requires `Join` and `Replay`. Expired, foreign or future positions also require `Snapshot`. Authorization and budget errors end the attempt.

Allow up to 65,456 bytes per JSON value in the 65,536-byte socket queue. Bound snapshots and inputs before encoding. Idle streams send a comment every five seconds. A full queue or a ten-second write stall disconnects that viewer.

### Apply ordered events in a browser

Serve [realtime.mjs](client/realtime.mjs) beside your application. This dependency-free module uses native EventSource or WebSocket. The log server above only serves data.

```js
import { eventStream } from './realtime.mjs'

let lines = []
const log = eventStream('/events', {
  onSnapshot(batch) {
    if (!Array.isArray(batch) || !batch.every(line => typeof line === 'string')) {
      throw new TypeError('Invalid log')
    }
    lines = batch
  },
  onUpdate(line) {
    if (typeof line !== 'string') throw new TypeError('Invalid line')
    lines = [...lines, line].slice(-8)
  }
})
```

Both transports call `onSnapshot(data, next)` and `onUpdate(data, next)` synchronously. Validate before mutating your view. The subscription's `cursor` starts at `null` and advances after the handler succeeds. It contains the exact `id`, a decimal `stream` string and a `bigint` revision. Duplicate updates are ignored. A gap, invalid ID, stale snapshot or thrown handler requests a new snapshot and preserves the last applied cursor. The client cannot undo partial changes inside a handler.

- Use `signals: { pointer(data, cursor) { ... } }` for named JSON signals. They never advance the cursor. The supplied cursor is null until a snapshot is applied. Use `reset()` for fresh state and `close()` to stop permanently.
- EventSource retries with its last ID. `onOpen()` reports an open connection and `onClose()` reports a terminal failure. When payloads include a revision, check it in `validateUpdate(data, id, current)` and throw on mismatch. The browser can inherit an earlier ID when a frame omits its own.
- [socketStream](#try-a-websocket) expects JSON `{event, id, data}` frames. It adds `last` to the fields from `hello()` on each open. Use `reconnect()` to retry from the applied position. An optional async `beforeReconnect(signal)` can refresh a session. `send(value)` accepts JSON only when open with no buffered writes. A false result leaves retry or coalescing to the caller.
- `onRetry(error)` reports recovery. A dropped connection can retry without an error argument. `retryMs` defaults to 1000 for client-managed retries. Native SSE retry timing belongs to the browser.

For a custom transport, `nextCursor(current, event, id)` returns the next position, returns null on duplicate updates and throws on invalid transitions.

### Show live pointers alongside ordered edits

The [shared canvas](examples/events/presence_tests.blood) gives each tab an ordered edit subscription and a `.Latest` roster subscription. Group tabs by authenticated principal with `hub.members`. Check `hub.registered` after publication and expiry to remove evicted tabs promptly.

- Keep one [Signal](src/signal.blood) per tab. `Signal.new<Position>(5_000)?` gives a pointer a five-second lifetime. Use monotonic server milliseconds and bound the tab count.
- Call `update(.Some(position), now_ms)` to renew, `update(.None, now_ms)` to clear and `expire(now_ms)` on idle ticks. When any returns true, publish the complete roster from `current(now_ms)`, even when empty. Pointer expiry leaves edits connected.
- After an authorized poll, send `realtime.sse.signal(conn, "pointer", value)`. Signals omit the ID to preserve ordered recovery. Names accept 1–48 ASCII letters, digits, hyphens or underscores except `snapshot`, `update`, `open` and `error`.
- To detect a silent browser, renew a separate lease by authenticated request. Check the principal, feed and connection generation. On expiry or disconnect, close both subscriptions and the socket, discard the pointer and rebuild membership.

## Serve WebSocket clients

The [log example](examples/events/socket.blood) uses one nonblocking socket per viewer. The application defines the message format, authenticates the connection and authorizes each command. The sample trusts local callers. Use cleartext loopback only for this example. Blood 0.0.23 rejects upgrades in its TLS exchange loop.

1. Validate the host, origin and credentials. Return `realtime.ws.upgrade(req)` on a streaming GET route. To carry an authenticated principal ID into `Exchange.on_upgrade`, pass it as the second argument and read `flight.raw()` in the callback. This application tag defaults to zero. Hand the detached connection to its owner through a bounded channel. Return it to the dispatcher if the handoff fails. [The example exchange](examples/events/main.blood) shows both paths.
2. Call `realtime.ws.Socket.open(move conn, now_ms)` on a detached connection from the cleartext socket reactor. Use monotonic milliseconds. On each tick, call `socket.receive(now_ms)` a bounded number of times. Validate the returned text before acting on it. `None` means try again on a later tick.
3. For an ordered feed, call `hub.follow(principal, feed, last)` under the same owner as the document. The result holds a reader and an optional cursor. When present, capture the matching snapshot and send it first. Otherwise start polling immediately. Malformed or unavailable positions request a snapshot. Authorization and budget errors propagate. Keep `cursor.id()` as text and advance the client's position only after applying a snapshot or ordered update.
4. Queue typed JSON values with `socket.queue(value)` and call `socket.flush(now_ms)` outside the state lock, even on idle ticks. Use `pending_bytes()` to bound the next batch. A successful flush can leave unsent bytes. On any failure, close the reader and consume the socket with `socket.close()`. Detached peers have no HTTP close callback.

Incoming masked text messages are limited to 16 KiB across all fragments. A socket may retain an incomplete frame and a partial message at once. The 64 KiB outbound queue includes frame headers and control frames. A single JSON value can occupy at most 65,532 bytes. Bound values before encoding. The adapter does not negotiate extensions or accept binary messages.

The adapter sends a ping every five seconds. After 20 seconds without a matching pong or 10 seconds without write progress, both `receive` and `flush` return `Closed`. At either deadline, `receive` stops delivering commands, including text already buffered on the socket.

## Development

- `make verify` checks source style, tests, ownership, types and lint.
- `make client` checks the optional JavaScript module with Node. No package install is needed.
- `make extended` also builds the server and runs optimized tests, memory guards, a seed sweep and the benchmark checksum.
- `make bench` measures the recovery decision in isolation.

See [TESTING.md](TESTING.md) for what the checks cover and [AGENTS.md](AGENTS.md) for the agent workflow.

## License

[MIT](LICENSE) © 2026 Blood Realtime contributors
