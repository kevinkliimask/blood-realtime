# Testing live streams

Test what the subscriber can observe. Keep a test when it catches a plausible regression in ordering, access, recovery, resource use or a public promise. Choose the simplest boundary that exposes the failure.

## Commands

| Check | Command |
| --- | --- |
| Focus one file | `.tools/blood test src/recovery_tests.blood` |
| Check the public examples | `.tools/blood test examples/reconnect/` |
| Exercise the HTTP consumer | `.tools/blood test examples/events/` |
| Restore a saved log and reconnect at an old generation | `.tools/blood test -k 'restored log'` |
| Build the loopback HTTP server | `make example` |
| Mix ordered edits with pointer positions | `.tools/blood test examples/events/presence_tests.blood` |
| Close one tab and expire the last tab on a test clock | `.tools/blood test -k 'client heartbeat'` |
| Check roster access, revocation and subscription eviction | `.tools/blood test src/access_tests.blood` |
| Check signal renewal, explicit removal and expiry | `.tools/blood test src/signal_tests.blood` |
| Check WebSocket upgrades, framing, timeouts and loopback I/O | `.tools/blood test ws/` |
| Check shared wire IDs, replay authorization and budgets | `.tools/blood test src/follow_tests.blood` |
| Check ordered JavaScript cursors with Node | `make client` |
| Check SSE framing, limits and recovery | `.tools/blood test sse/stream_tests.blood` |
| Revoke two readers during SSE replay | `.tools/blood test -k 'revocation during SSE replay'` |
| Evict a blocked SSE reader on the last write and recover without a new event | `.tools/blood test -k 'blocked SSE'` |
| Exercise delivery under pressure | `.tools/blood test src/delivery_tests.blood` |
| Reproduce one seed | `.tools/blood test -k 'retained suffix' --seed 17` |
| Run normal checks | `make verify` |
| Check optimized, guarded and seeded runs | `make extended` |
| Measure the recovery decision | `make bench` |

Blood can reuse a previous test result. Read the selected, executed and cached counts separately. A zero-match filter is a failed check. The README example is compared with the consumer test by `make style`.

## Selecting tests

- **Pure rules** belong in sibling `*_tests.blood` files. Include exact boundaries. A cursor at the eviction floor still has a complete suffix. One revision earlier forces a snapshot.
- **Stateful components** should be tested through public operations with a tiny independent reference model. Generate short sequences of joins, publishes, evictions, retries and closes. Check the sequence after each step. Preserve the seed or Blood replay token for a failure and reduce it to the smallest case.
- **Effects** belong behind services. Supply fresh layers per test. Use `std.sys.Clock.Test` for expiration and make tests wait for an observed event. A deadline detects a hang. Sleeping cannot prove delivery.
- **Transport behavior** needs a real loopback connection for framing, reconnect headers, cancellation and cleanup. Use one browser test for behavior that requires a real browser, such as automatic EventSource retry. Never direct load tests at a public server.

For regressions, demonstrate the failure before fixing it. Prefer extending a focused test over adding another copy of a scenario. Keep subscriber state and delivered IDs in assertions. Mock call counts rarely prove correctness.

## Verify setup

Run `make consumer` from the checkout after committing package changes. It creates two temporary applications outside the workspace, resolves the packages from the local Git HEAD and checks the frozen dependency graph. It runs the recovery tests with zero runtime capabilities and builds the HTTP example with both transports. Local Git dependencies use the checkout's committed contents. The command removes both temporary apps on exit.

For changes to setup, start with a clean checkout and an empty Blood package cache. Run `export BLOOD_CACHE_DIR="$(mktemp -d)"` in a fresh shell to isolate the cache. Blood 0.0.23 uses `pkg fetch` to download the revisions in `package.lock`. The subsequent `pkg fetch --frozen` checks the cached graph without downloading anything. Run `make setup` twice, then `git diff --exit-code -- package.lock` and `make extended`.

On macOS, if the linker reports an unknown architecture in `libSystem.B.tbd`, check whether Clang and the SDK come from different installations. With full Xcode selected, try its bundled SDK for one run.

```sh
SDKROOT="$(xcode-select -p)/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk" make extended
```

## Replay and cancellation

The extended seed sweep covers cursor decisions, the history ring against a list, and a viewer reconnecting to a running feed. [Delivery tests](src/delivery_tests.blood) also check both join orders under byte pressure and cancel 32 readers at different points in replay. The publisher stops on the overflow event so a later publish cannot hide a missed disconnect. Verify the actual payloads and cursors alongside pending-byte and subscription counts.

These are deterministic in-process tests. They do not measure transport throughput or prove client receipt.

## HTTP and browser checks

The [client tests](client/cursor.test.mjs) check both unsigned 64-bit fields, including consecutive values above JavaScript's safe integer range. They cover duplicate delivery, gaps, stale snapshots, generation changes and malformed IDs. Run `make client` separately from the Blood checks.

In a browser, deliver the same update twice and verify a single application with no reconnect. Then skip a revision or send a snapshot with an invalid ID. Keep the last valid view intact until a fresh snapshot arrives. Disconnect during recovery and compare the next applied ID and payload against a second, uninterrupted client.

The [HTTP tests](examples/events/events_tests.blood) exercise the same routes and delivery loop as the [runnable server](README.md#run-the-server). They cover ordered replay, a stale cursor, snapshot ordering, denied reads and rejected writes. Blood's in-memory handler uses one placeholder connection ID. Ordinary replies trigger close callbacks, while a streaming GET has no socket to disconnect. The tests explicitly release that reader. [SSE tests](sse/stream_tests.blood) check invalid cursors, authorization, expiry, slot reuse, the encoded size boundary and exact wire fields.

For a socket check, follow the server instructions with two subscribers. Stop one after the first update, then append two lines. Reconnect with the saved ID and compare both streams. Append nine more lines while disconnected and retry the old ID. Expect a single snapshot containing the last eight accepted lines, followed by new updates. Stop and restart the server, then present the previous ID and verify an empty snapshot with a different generation.

For a live host, follow the same ordered feed in two browser profiles. Compare the rendered line numbers and final state against an independent raw stream reader. Deny a third principal even with a valid copied ID. Cut a connection during publication and verify that the browser's automatic retry resumes the retained suffix. Reload and verify a fresh snapshot. Check for idle heartbeat comments, abort the requests and confirm that all reader counts and pending bytes return to zero.

To test revocation, open two tabs for one principal and keep an independent reader connected. Resume both tabs from inside the retained window. Once each has received part of the replay, revoke access while both still have unread events. Verify both streams close, a copied ID and a fresh snapshot request are denied, and the other reader sees every later publication. Check unsent snapshots separately. After restoring access, reuse a connection slot with a new generation and deliver the old close callback. The new reader must remain connected.

For a mixed stream, move a pointer several times between edits. Check the raw event block for an omitted `id` field. An empty `id:` would clear the browser's resume position. Reconnect after the signal, confirm that the next edit arrives in order and verify that an expired pointer disappears.

Keep two tabs connected and renew just one pointer before its deadline. At the other pointer's deadline, check that only the renewed pointer remains. When the last pointer expires, publish an empty roster. Both tabs should still receive the next ordered edit without reconnecting. Use explicit monotonic times for the boundary checks.

Open two tabs with the same principal and a third with a different principal but the same display name. Expect two people and three edit subscriptions. Deny a reader permission to list members while still allowing edits to arrive. Leave one tab behind until history evicts its unread edit. Check that only its handle becomes unregistered and its pointer disappears. The other tab keeps the person online until it closes.

## WebSocket recovery

Run `make example` and start `.local/events`. Keep an SSE subscriber open while running the [WebSocket example](README.md#try-a-websocket). Compare the new line and ID on both connections. Disconnect, append two lines with HTTP, and send the earlier SSE ID in the first WebSocket message. Check the two missing revisions, then publish over the socket and reconnect over SSE from the preceding ID. Both directions must use the same generation. Repeat after nine missed lines and expect a snapshot.

The [adapter tests](ws/socket_tests.blood) exercise partial frames, split UTF-8, masking, control messages, per-message and output bounds, stalled writes, heartbeat expiry and a real loopback socket. The write deadline test models a blocked write and checks that a buffered command can reach the application one millisecond before the deadline and is refused at the deadline.

For a real stall, pause one reader after its snapshot. Publish until the server has unsent bytes for that reader, then stop. Check that the other reader has every update and the paused socket closes without another publication. Resume from its last fully applied ID. Check the exact missing suffix or a replacement snapshot if the gap exceeds the retained window. Verify that every subscription and queued byte is released on disconnect.

The [consumer tests](examples/events/events_tests.blood) switch transports using the last applied ID. For a browser app, check cursor movements in two contexts, force one connection to close without reloading the document, and compare the resumed view with the other client's state.

## Performance

`src/bench_tests.blood` uses 128 cursors per iteration, covering expired, recoverable, current and future positions. Its checksum must be independent of calibration. The extended suite checks it against `checksums.tsv`. The benchmark includes loop overhead. It measures neither network throughput nor fan-out.

Run comparable builds on the same idle machine. Alternate baseline and candidate runs, keep input and sample counts fixed, and record the commit, Blood version, CPU, median, p95 and memory. Save raw results outside the checkout.

```sh
.tools/blood bench -k recover --samples 25 --sums checksums.tsv --save before
.tools/blood bench -k recover --samples 25 --sums checksums.tsv --compare before
```

Profile allocations and retained memory before optimizing a hot path. Put stable allocation budgets on a small test wrapper. Avoid wall-clock assertions in unit tests. For end-to-end runs, count offered, accepted and actually received events separately. Report losses, duplicates, wrong recipients and generator lag before interpreting latency.

See Blood's [testing guide](https://github.com/anomalyco/blood/blob/v0.0.23/docs/guide/testing.md) and [performance guide](https://github.com/anomalyco/blood/blob/v0.0.23/docs/guide/perf.md).
