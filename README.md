# Blood Realtime

An experimental library for resuming live event streams in [Blood](https://blood-lang.org/).

[Get started](#get-started) · [Run the server](#run-the-server) · [Testing](TESTING.md) · [Contributing](CONTRIBUTING.md)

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

Pin the same full Git commit for each package. To try the core from a separate directory, set `repo` to an absolute path to this checkout after setup. Run the following in a new, empty directory outside any Blood workspace.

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
import { nextCursor } from './client/cursor.mjs'
let cursor = null
const socket = new WebSocket('ws://127.0.0.1:8787/live')
socket.onopen = () => socket.send(JSON.stringify({ last: cursor?.id ?? '' }))
socket.onmessage = ({ data }) => {
  const { event, id, data: value } = JSON.parse(data)
  const next = nextCursor(cursor, event, id)
  if (!next) return
  console.log(id, value)
  cursor = next
  if (event === 'snapshot') socket.send(JSON.stringify('Hello from WebSocket'))
  if (event === 'update') socket.close()
}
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

The [HTTP consumer](examples/events/events_tests.blood) receives `Last-Event-ID: 7:1` through a Blood `http.Exchange` route. The viewer gets revision 2 before the new revision 3. Run it with `.tools/blood test examples/events/`.

The optional `realtime.sse` package depends on Blood's `http` package. See the [consumer manifest](examples/events/package.blood) and [workspace grants](workspace.blood) for the required Clock, Fs, Net, Process, Random and Scheduler permissions. Applications using only `realtime` can omit the adapter and those grants.

1. Register a streaming GET route. Authenticate the request and verify its origin before reading application state. Use a same-origin session cookie and keep credentials out of stream URLs.
2. Under one owner per reactor, call `realtime.sse.connect` with the hub, feed, authenticated principal, full `http.ConnId`, last event ID (or `""`) and a snapshot matching the current head. Map access failures to an HTTP error before starting the stream. Store the returned stream and optional first frame, then return `realtime.sse.outcome()`.
3. Send any initial `snapshot` first. Poll `stream.next(mut hub)` for `update` frames in bounded batches. Release the owner before writing each batch with `realtime.sse.send`. Stop on an error or a false return and close the connection with `reactor.close_stream_sockets`. Successful writes include queued frames and do not confirm receipt.
4. In `Exchange.on_close`, remove the entry for that exact connection generation and call `stream.close(mut hub)`. Discard pending frames when access is revoked or a subscription closes.

While `reactor.stream_queued(stream.conn)` reports unsent bytes, pause polling that reader and continue serving the others. Call `hub.expire()` on idle ticks. After expiry or a publish, check `stream.registered(hub)` even for blocked readers. If it returns false, discard any unsent snapshot and close that connection immediately. This lets a reader recover even when the final event pushed it past the retention limit. Resume with the last ID the client actually received.

Event data is JSON. IDs contain two unsigned decimal integers, `stream:revision`. Preserve the ID as text in the browser so large values stay exact. [EventSource](https://html.spec.whatwg.org/multipage/server-sent-events.html#the-last-event-id-header) sends its last ID on automatic retry. Reloading creates a new EventSource with no such position. If the application cannot apply an ordered event, reconnect with a fresh EventSource to request a snapshot.

The SSE adapter and the WebSocket example use [`hub.follow`](src/follow.blood) for ordered recovery. Missing or malformed IDs request a snapshot with `Snapshot` and `Join` permission. A well-formed ID requires `Join` and `Replay` first. A current ID waits for live data. An expired, foreign or future position also requires `Snapshot` to replace the state. A denial or a pending-byte limit ends the attempt without a snapshot.

The adapter caps each encoded JSON value at 65,456 bytes, leaving space for framing in the 65,536-byte socket queue. Bound application inputs before encoding. A stalled write times out after 10 seconds. An idle stream receives a comment heartbeat every 5 seconds. A full socket queue disconnects that viewer. Size the hub's payload limit and the application's snapshot to fit, and bound any batches the application holds outside the hub.

### Revoke access during replay

Under the same owner that handles joins, deny the principal in the access policy and call `hub.revoke(principal, feed)` for each affected feed. The policy blocks reconnects even with a valid ID. Revocation removes every matching subscription and its unread work. Other readers keep their positions.

The application still owns any initial snapshot or frame it has already taken from the hub. Drop those frames, remove the affected streams from the delivery loop and keep their full `http.ConnId` values. Close them with `reactor.close_stream_sockets` before the next write. A slot number alone can refer to a new connection. Bytes already handed to the network may still arrive. Restoring access allows a fresh subscription without reviving an old one.

### Apply ordered events in a browser

Serve [cursor.mjs](client/cursor.mjs) with your app as a JavaScript module. It has no dependencies. Keep a cursor per ordered feed and start with `null` on a fresh page. The following example tracks the last eight lines from the log server on the same origin.

```js
import { nextCursor } from './cursor.mjs'

let cursor = null
let lines = []
function follow() {
  const source = new EventSource('/events')
  function receive({ type, lastEventId, data }) {
    try {
      const next = nextCursor(cursor, type, lastEventId)
      if (!next) return
      const value = JSON.parse(data)
      const batch = type === 'snapshot' ? value : [value]
      if (!Array.isArray(batch) || !batch.every(line => typeof line === 'string')) {
        throw new TypeError('Invalid log data')
      }
      lines = type === 'snapshot' ? batch : [...lines, value].slice(-8)
      cursor = next
    } catch {
      source.close()
      setTimeout(follow, 1000)
    }
  }
  source.addEventListener('snapshot', receive)
  source.addEventListener('update', receive)
}
follow()
```

`nextCursor` returns the original `id`, a decimal `stream` string and a `bigint` revision. A repeated update returns `null`. The helper throws on gaps, malformed IDs, updates from a different stream and older snapshots of the same stream. A snapshot can replace the generation or refresh the current revision. Validate your own payloads and save the cursor only after applying them. Handle presence and other replaceable signals separately.

### Show live pointers alongside ordered edits

The [shared canvas example](examples/events/presence_tests.blood) uses one HTTP connection for two different kinds of data. Edits use an ordered feed. Pointer positions use a separate `.Latest` feed, so a newer position replaces an unread one. Publish a complete roster when several people share a single latest-value feed.

Give all tabs in the same authenticated session the same principal. With one edit subscription per tab, `hub.members(server, edits)?` returns one row per person and a tab count. Closing one of two tabs leaves that person online. Keep display names and pointers in the application and share only the fields other viewers may see.

An SSE heartbeat travels from server to browser. To detect a silent browser, ask the client to renew a per-connection lease with an authenticated HTTP request. Match the principal, feed and full connection generation before renewing. Use a separate `Signal` for the lease. When it expires, explicitly close that subscription and its socket before recomputing membership. A reconnect gets a fresh lease. Allow for browsers slowing down timers in background tabs.

An overloaded tab can lose its reader while its socket is still open. After publishing or expiring history, use `hub.registered(subscription)` on a server-owned handle to remove that tab's pointer without consuming an edit. Registration alone says nothing about client receipt. Continue to authorize reads through `poll`.

Keep a [`realtime.Signal<T>`](src/signal.blood) per authenticated tab for short-lived state such as a pointer or typing indicator. `Signal.new<Position>(5_000)?` starts empty with a five-second lifetime. Use monotonic milliseconds from the server throughout. A zero lifetime fails with `InvalidLimits`. Each signal owns at most one value. Limit the number of tabs and validate each input before storing it.

- Call `update(.Some(position), now_ms)` on activity or `update(.None, now_ms)` to clear it. An identical update renews an active value and returns `false`, avoiding a redundant broadcast.
- Call `expire(now_ms)` on idle ticks. At the deadline it drops the value and returns `true` once. The tab stays connected and keeps its ordered subscription.
- When `update` or `expire` returns `true`, rebuild the roster from each tab's `current(now_ms)` and publish it, even when it becomes empty. The result is a borrowed value or `None`. A read hides expired data even before the next tick.

After an authorized poll, pass the replaceable value to `realtime.sse.signal(conn, "pointer", value)` and send the returned delivery on that connection. A signal omits the SSE `id` field. A disconnect immediately after a pointer update still resumes from the last ordered edit. Rebuild presence on each join and discard the tab's signal and both subscriptions on disconnect.

Signal names accept 1–48 ASCII letters, digits, hyphens or underscores. The adapter reserves `snapshot`, `update`, `open` and `error`. Invalid names fail with `InvalidPayload`. Signals follow the same JSON size limit as ordered events.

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
