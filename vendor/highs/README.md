# HiGHS 1.16.1

The solver behind `src/exact-worker.mjs`: finds the cheapest plan and proves it. Unchanged files of the npm package
`highs` 1.16.1 (`build/highs.mjs`, `build/highs.wasm`, `LICENSE`), made by the HiGHS project from
https://github.com/ERGO-Code/highs-js. MIT licence. It runs on the user's computer and makes no request but for `highs.wasm` beside it.

SHA-256:

    2ff9053ac85e9474a4ad9b373c5ed85b71e3c49c549b61d4551301debb6bbaf5  highs.mjs
    6d9b2ac11cf8e748df49ad1a55866dcc41ebf0669a907b4c7193fbeaa9cfe708  highs.wasm

To update: `npm pack highs@<version>`, copy the three files, write the new sums here, run `bash tests/run-all.sh`.
