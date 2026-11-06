// Next 14 writes diagnostic traces to a fixed filename, which can be locked on Windows.
// Redirect only that stream; all other filesystem operations keep their normal behavior.
const fs = require("node:fs");
const path = require("node:path");

const projectRoot = path.resolve(__dirname, "..");
const lockedTrace = path.join(projectRoot, ".next", "trace");
const traceDirectory = path.join(projectRoot, ".next-build-traces");
const createWriteStream = fs.createWriteStream;
const readdir = fs.promises.readdir;

// Next's cleanup retries EPERM indefinitely in this version. Hide only the locked
// diagnostic file from that directory listing, so it remains untouched.
fs.promises.readdir = async function (directory, ...args) {
  const entries = await readdir.call(this, directory, ...args);
  if (typeof directory === "string" && path.resolve(directory).toLowerCase() === path.dirname(lockedTrace).toLowerCase()) {
    return entries.filter((entry) => (typeof entry === "string" ? entry : entry.name) !== "trace");
  }
  return entries;
};

fs.createWriteStream = function (file, ...args) {
  if (typeof file === "string" && path.resolve(file).toLowerCase() === lockedTrace.toLowerCase()) {
    fs.mkdirSync(traceDirectory, { recursive: true });
    file = path.join(traceDirectory, `trace-${process.pid}-${Date.now()}.jsonl`);
  }
  return createWriteStream.call(this, file, ...args);
};
