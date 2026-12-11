# Read-only Code Mode experiment

This is an opt-in research fixture, excluded from the npm package. Build the parent package, run `npm ci` in this directory and run `npm test`. From a project with Steercards credentials, pass the absolute path to `code.mjs`, the board ID, and the program on stdin:

```sh
node /path/to/experiments/code-mode/code.mjs 186 < /path/to/experiments/code-mode/review.js
```

The example returns reviewed parents with unfinished children. It resolves the board's status option named 검토중. Adapt the status name for other boards.

The host calls the Steercards API under the project's current authorization and pins the board ID for every read. The QuickJS WebAssembly guest has two functions, `board()` and `card(numericId)`, returning JSON strings. It receives no filesystem, shell, environment, write tool or network binding. Each query has an eight-second deadline, 20 remote reads, a 12 MiB guest heap, a 16 KiB program and result budget and a 512 KiB budget for each read. A budget or remote failure that the program catches marks the result incomplete. An uncaught failure exits nonzero.

In the fixed-board test, both paths read one board and two cards and return the same key/link. The three ordinary results contain 347 JSON bytes. The guest returns 28 JSON bytes before its report envelope. A model can submit one program instead of receiving the board and then requesting its card details. This comparison measures calls and bytes. Actual model turns and billing depend on the host. The extra WASM dependency, resource limits and separate read API warrant more representative workloads before including this in the CLI release.

A second test against the actual local API and PostgreSQL put one parent in review with one unfinished child. The ordinary board/detail commands and the experiment returned the same key and URL. Both made two product reads. The ordinary data payloads totaled 2,726 bytes and the final list was 63 bytes. In one macOS run the two CLI processes took 513 ms and the experiment took 596 ms including startup. These timings and byte counts exclude model execution and are specific to this board.
