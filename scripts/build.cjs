const path = require("node:path");
const { spawnSync } = require("node:child_process");

const traceRedirect = path.join(__dirname, "redirect-next-trace.cjs");
const env = {
  ...process.env,
  NODE_OPTIONS: [process.env.NODE_OPTIONS, `--require=${JSON.stringify(traceRedirect)}`].filter(Boolean).join(" "),
};
const result = spawnSync(process.execPath, [require.resolve("next/dist/bin/next"), "build"], {
  cwd: path.resolve(__dirname, ".."),
  env,
  stdio: "inherit",
  windowsHide: true,
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
