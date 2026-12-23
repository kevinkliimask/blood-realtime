# Testing live streams

Test what the subscriber can observe. Keep a test when it catches a plausible regression in ordering, access, recovery, resource use or a public promise. Choose the simplest boundary that exposes the failure.

## Commands

| Check | Command |
| --- | --- |
| Focus one file | `.tools/blood test src/recovery_tests.blood` |
| Check the public example | `.tools/blood test examples/reconnect/` |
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

## Performance

`src/bench_tests.blood` uses 128 cursors per iteration, covering expired, recoverable, current and future positions. Its checksum must be independent of calibration. The extended suite checks it against `checksums.tsv`. The benchmark includes loop overhead. It measures neither network throughput nor fan-out.

Run comparable builds on the same idle machine. Alternate baseline and candidate runs, keep input and sample counts fixed, and record the commit, Blood version, CPU, median, p95 and memory. Save raw results outside the checkout.

```sh
.tools/blood bench -k recover --samples 25 --sums checksums.tsv --save before
.tools/blood bench -k recover --samples 25 --sums checksums.tsv --compare before
```

Profile allocations and retained memory before optimizing a hot path. Put stable allocation budgets on a small test wrapper. Avoid wall-clock assertions in unit tests. For end-to-end runs, count offered, accepted and actually received events separately. Report losses, duplicates, wrong recipients and generator lag before interpreting latency.

See Blood's [testing guide](https://github.com/anomalyco/blood/blob/v0.0.19/docs/guide/testing.md) and [performance guide](https://github.com/anomalyco/blood/blob/v0.0.19/docs/guide/perf.md).
