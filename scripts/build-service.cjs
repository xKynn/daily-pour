const path = require("node:path");
const fs = require("node:fs");
const esbuild = require(require.resolve("esbuild", { paths: [process.cwd()] }));

const entryPoints = ["src/server.ts"];
if (fs.existsSync("src/migrate.ts")) entryPoints.push("src/migrate.ts");
esbuild.buildSync({
  entryPoints,
  outdir: "dist",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  packages: "external",
  sourcemap: true,
});
// Keep a consistent image layout for both services.
fs.mkdirSync(path.resolve("migrations"), { recursive: true });
