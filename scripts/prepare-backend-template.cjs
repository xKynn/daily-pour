const fs = require("node:fs");
const path = require("node:path");
const source = path.join(__dirname, "../infra/backend.json");
const output = path.join(__dirname, "../infra/backend.deploy.json");
const template = JSON.parse(fs.readFileSync(source, "utf8"));
const compact = JSON.stringify(template);
if (Buffer.byteLength(compact) > 51200) throw new Error("Template exceeds CloudFormation inline limit");
fs.writeFileSync(output, compact + "\n");
console.log(`Prepared ${Buffer.byteLength(compact) + 1} byte deployment template`);
