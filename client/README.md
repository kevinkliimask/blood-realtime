# Blood Realtime browser SDK

Install the browser SDK from the [v0.2.0 release](https://github.com/kevinkliimask/blood-realtime/releases/tag/v0.2.0) with npm.

```sh
npm install https://github.com/kevinkliimask/blood-realtime/releases/download/v0.2.0/blood-realtime-0.2.0.tgz
```

For a plain browser module, serve [realtime.mjs](https://github.com/kevinkliimask/blood-realtime/releases/download/v0.2.0/realtime.mjs) beside your app and import from `'./realtime.mjs'`. The package includes TypeScript declarations and has no runtime dependencies.

## Subscribe with EventSource

The [log server](https://github.com/kevinkliimask/blood-realtime/blob/v0.2.0/GUIDE.md#run-the-server) serves data. This example assumes the app serves `/events` on the same origin.

```js
import { eventStream } from 'blood-realtime'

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

## Subscribe with WebSocket

Type parameters describe the snapshot, update, named signals and outbound command. These types do not validate incoming JSON. Validate untrusted data before changing application state.

```ts
import { socketStream } from 'blood-realtime'

type Point = { x: number, y: number }
let notes: string[] = []
const board = socketStream<string[], string, { pointer: Point }, Point>('/live', {
  hello: () => ({ room: 'blue' }),
  onSnapshot(batch) { notes = batch },
  onUpdate(note) { notes.push(note) },
  signals: { pointer(point) { console.log(point.x, point.y) } }
})

function pointAt(x: number, y: number) {
  return board.send({ x, y })
}
```

The server sends JSON `{event, id, data}` frames. On each open the SDK adds `last` to the synchronous fields from `hello()`. `send` returns false when disconnected or a write is buffered. The caller decides when to retry or coalesce. A successful send confirms local acceptance only. [Runnable log example](https://github.com/kevinkliimask/blood-realtime/blob/v0.2.0/GUIDE.md#try-a-websocket)

## Recovery

- Apply `onSnapshot(data, next)` and `onUpdate(data, next)` synchronously. The cursor starts at `null` and advances only on success. It contains the exact `id`, decimal `stream` string and `bigint` revision.
- Both `update` and `latest` call `onUpdate`. An `update` requires the next revision. A `latest` event replaces the complete value and may skip revisions in the same stream after a snapshot. Both ignore duplicates and stale revisions. The name `latest` is reserved for these replacements.
- Gaps in ordered updates, invalid IDs, stale snapshots and failed handlers trigger a fresh snapshot. The last applied cursor stays visible. The SDK cannot undo changes made inside a handler.
- Signals never advance the cursor. Their second argument is `null` until the current subscription has applied a snapshot.
- EventSource handles network retries. `onOpen` reports an open connection and `onClose` a terminal failure. A frame missing its ID can inherit the previous one. If payloads include revisions, check them in `validateUpdate(data, id, current)` before duplicate suppression.
- On WebSocket, `reconnect()` retries from the applied position. An async `beforeReconnect(signal)` can refresh the session. `onRetry(error)` reports recovery, sometimes without an error argument.
- Call `reset()` for fresh state or `close()` to stop permanently. For a custom transport, `nextCursor(current, event, id)` returns the next position or `null` for duplicates and throws on invalid transitions.

### Retry timing

WebSocket reconnects and EventSource recovery after an application error use exponential backoff with jitter. Each subscription starts with a one-second ceiling. Each retry waits randomly between half the ceiling and the ceiling, then doubles the ceiling up to 30 seconds. Applying a snapshot or update resets it. Opening the connection, duplicates and signals leave it unchanged. The browser controls ordinary EventSource network retries.

In 0.2, `retryMs` sets the initial ceiling in milliseconds. Use an integer from 1 to 30000. Zero and other out-of-range values throw a `RangeError`.

## Development

From the repository root with Node 22+ and npm, run `make client-build` to regenerate both files. Run `make client` to check for stale output, type-check the declarations and run the SDK tests.
