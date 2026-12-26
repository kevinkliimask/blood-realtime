# Testing live streams

Choose the smallest test that observes a subscriber-visible failure. Use a test clock for expiry, a reference model for generated operations and a loopback connection for wire behavior. Preserve the seed or replay token for a failure. Check selected, executed and cached counts separately. Zero matches fail the check.

## Commands

| Scope | Command |
| --- | --- |
| Focus one suite | `.tools/blood test src/delivery_tests.blood` |
| Reproduce a seed | `.tools/blood test -k 'retained suffix' --seed 17` |
| Adapters and consumers | `.tools/blood test sse/`, `.tools/blood test ws/`, `.tools/blood test examples/events/` |
| Style, tests, ownership, types and lint | `make verify` |
| Run the local replay example with Node 22+ | `make demo` |
| Real EventSource and WebSocket recovery (Node 22+, npm, Chrome, free port 8787) | `make browser` |
| Browser SDK, generated files and TypeScript declarations (Node 22+, npm) | `make client` |
| Also build the server, run release and guard tests, sweep seeds and check benchmark sums | `make extended` |
| Install both examples outside the workspace from committed Git HEAD | `make consumer` |

For setup changes use a clean checkout and `export BLOOD_CACHE_DIR="$(mktemp -d)"` in a fresh shell. Run `make setup` twice, then `git diff --exit-code -- package.lock` and `make extended`. The first fetch populates the cache and the frozen fetch verifies it. On macOS use matching Clang and SDK installations if the linker rejects `libSystem.B.tbd`.

## Recovery checks

Run [the server](GUIDE.md#run-the-server) locally. Compare actual payloads and IDs against an uninterrupted reader. Use a deadline to detect a hang and observed events to establish delivery.

- **Replay.** Disconnect after one update, publish two more and resume over [WebSocket](GUIDE.md#try-a-websocket) with the SSE ID. Repeat in reverse. Nine missed updates require a snapshot of the last eight lines. Restarting requires an empty snapshot with a new generation.
- **Browser.** Deliver an update twice, then skip a revision or send an invalid snapshot ID. Expect one application, then recovery with the last valid view intact. Disconnect during recovery. Check the next applied ID and test native EventSource retry separately from reload.
- **Access.** Revoke two tabs mid-replay. Reject both a copied ID and a fresh join. Drop unsent snapshots. Other principals must continue receiving updates. Reuse a slot and deliver its old close callback to check generation isolation.
- **Pressure.** Block a reader, publish until it falls behind, then stop publishing. Expect disconnection without another write. Resume at the last applied ID and verify the exact suffix or a snapshot. Check reader counts and queued bytes return to zero.
- **Presence.** Open two tabs for one principal and one for another with the same name. Expect two people and three subscriptions. Deny roster access independently. Renew one pointer, expire the others and finally publish an empty roster. Verify the signal omits the SSE ID field and the next ordered edit still arrives.

## Performance

Run `make bench` for the in-process [benchmarks](src/bench_tests.blood). Each iteration includes its own setup and cleanup. The delivery benchmarks use a fixed clock and an allow-all policy. `make extended` checks the [checksums](checksums.tsv).

| Benchmark | Work per iteration |
| --- | --- |
| `recover` | Decide recovery for 128 positions across one retained window. |
| `publish` | Publish 32 strings of 1,024 bytes with no readers. |
| `fanout` | Publish 32 short strings and poll 16 readers after each publish. |
| `fanout_256` | Repeat `fanout` with 256 distinct viewers, the default subscription limit. |
| `fanout_64_feeds` | Repeat `fanout_256` with the active feed first among 64 feeds. |
| `fanout_last` | Repeat `fanout_64_feeds` with the active feed last. |
| `sparse_control` | Publish 2,048 short strings to four readers on the second of two feeds. |
| `sparse` | Repeat `sparse_control` with 252 idle readers on the first feed sharing the same hub budget. |
| `updates` | Deliver 32 typed JSON edits in order. For every edit, publish four positions and read only the latest. |
| `reconnect` | Resume 16 times from the retention floor and consume eight edits each time. |

Run comparable builds on the same idle machine. Alternate baseline and candidate runs, keep input and sample counts fixed, and record the commit, Blood version, CPU, median, p95 and memory. Save raw results outside the checkout.

```sh
.tools/blood bench -k recover --samples 25 --sums checksums.tsv --save before
.tools/blood bench -k recover --samples 25 --sums checksums.tsv --compare before
```

Profile allocations and retained memory before optimizing a hot path. Put stable allocation budgets on a small test wrapper. Avoid wall-clock assertions in unit tests. For end-to-end runs, count offered, accepted and actually received events separately. Report losses, duplicates, wrong recipients and generator lag before interpreting latency.

See Blood's [testing guide](https://github.com/anomalyco/blood/blob/v0.0.23/docs/guide/testing.md) and [performance guide](https://github.com/anomalyco/blood/blob/v0.0.23/docs/guide/perf.md).

## WebSocket soak

Build with `make example`, then run `node scripts/soak.mjs` with Node 22+ and port 8787 free. [CI](.github/workflows/ci.yml) runs this short test on Ubuntu for every push and pull request. The [manual workflow](.github/workflows/soak.yml) also runs `--full` for about 31 minutes.

The short test first sends 32 consecutive WebSocket commands and checks all 64 deliveries across the sender and a second reader. It reports elapsed time for comparison.

Both runs use eight clients and 1 KiB JSON values at 50 publications per second. After each drain, four readers replay an edit and four check a snapshot. Every received ID and payload must match.

On Linux the runner samples server RSS each minute and checks that descriptor and thread counts return to baseline after each cycle. Compare memory across the four drains. RSS includes allocator overhead and cannot establish a leak bound.
