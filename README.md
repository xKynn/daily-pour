# DailyPour

A browser pouring game built with Next.js, React, Canvas 2D, and LiquidFun WASM.
Hold to tilt a pre-filled pitcher and release to stop. Each round allows one pour;
start a new round to try again. Different vessels and liquids change the challenge.

## Run locally

Use Node.js 18.17 or newer and npm:

```sh
npm ci
npm run dev
```

- Game: http://localhost:3000/
- Fluid experiments: http://localhost:3000/fluid-lab

## Production build

```sh
npm run build
```

The build exports the static site to `out/` for S3 and CloudFront hosting.
`npm start` is not used for this static export.

On Windows, the build wrapper redirects Next.js diagnostic traces to
`.next-build-traces/trace-<process>-<timestamp>.jsonl` and skips the old
`.next/trace` during cleanup. This avoids a locked trace without changing its
permissions or modifying Next.js dependencies.

Stop the development server before building on Windows to avoid competing writes
to the Next.js output directory.

## Project files

- `app/`: game page, styles, and the fluid lab.
- `components/GameCanvas.tsx`: particle simulation and rendering.
- `lib/`: vessel profiles, liquids, scoring helpers, and the WASM loader.
- `public/box2d/`: LiquidFun WASM binaries needed by the browser loader.
- `package-lock.json`: pinned dependency tree for reproducible installation.

The WASM assets correspond to the `box2d-wasm` npm alias for `liquidfun-wasm`.
When upgrading that dependency, update both binaries from its `dist/es/` folder.

Dependencies, generated builds, environment files, editor/agent tooling, personal
documents, and old scratch probes are intentionally excluded from version control.
