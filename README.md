# <img src="docs/logo.png" width="40" height="40" align="top" alt=""> Blood Realtime

[![Verify](https://github.com/kevinkliimask/blood-realtime/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/kevinkliimask/blood-realtime/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/kevinkliimask/blood-realtime)](https://github.com/kevinkliimask/blood-realtime/releases/latest)

Resume ordered event streams in [Blood](https://blood-lang.org/) over SSE or WebSockets. The library keeps a bounded history in memory. Your app supplies authentication, a clock and snapshots.

## Get started

Run a complete disconnect and replay on your machine. You need Node 22+, Make, Git, curl, tar, shasum and Clang 16+ on [a supported platform](https://github.com/anomalyco/blood/tree/v0.0.23#readme).

```sh
git clone --branch v0.2.0 --depth 1 https://github.com/kevinkliimask/blood-realtime.git
cd blood-realtime
make setup
make demo
```

The [demo](examples/events/demo.mjs) starts a temporary server on `127.0.0.1:8787`. It receives `Build started`, disconnects and misses `Build finished`. On reconnect, the server replays just that second line. The demo then stops the server.

Already using Blood 0.0.23? Add the dependency-free [core](src/package.blood) in your project.

```sh
blood pkg add github:kevinkliimask/blood-realtime@v0.2.0 --path src --name realtime
```

For a browser app, install the [TypeScript and JavaScript SDK](client/) with `npm install blood-realtime@0.2.0`.

[Server integration](GUIDE.md) · [Examples](examples/)

## How recovery works

A cursor such as `7:40` records the stream generation and the last applied revision. Authorize every join and resume. Give each rebuilt stream a fresh ID.

```mermaid
flowchart TD
    A[Authorized reader] --> B{Check cursor against history}
    B -->|Retained| C[Replay missing edits]
    B -->|Gap or new stream| D[Send snapshot]
    B -->|Current| E[Live updates]
    C --> E
    D --> E
    E --> F[SSE or WebSocket]
```

## Demo

[Create a demo board](https://blood-tandem.vercel.app/), choose **Share → Copy editor link** and open the link in a second browser profile. Edits and pointers use separate feeds. Anyone with the board ID can join, so use sample content. [View the source](https://github.com/kevinkliimask/tandem)

![Two people move notes on a shared board. The third note appears when the viewer reconnects.](docs/replay.gif)

The API is experimental. See [testing](TESTING.md), [contributing](CONTRIBUTING.md) and the [MIT license](LICENSE).
