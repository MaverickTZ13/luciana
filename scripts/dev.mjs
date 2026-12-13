import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
await import("./build.mjs");
const cli = fileURLToPath(
  new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url),
);
const extraBindings = [];
if (existsSync(".env")) {
  for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const eq = trimmed.indexOf("=");
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (k && v) extraBindings.push("--binding", `${k}=${v}`);
  }
}
const processHandle = spawn(
  process.execPath,
  [
    cli,
    "pages",
    "dev",
    "dist",
    "--ip",
    "127.0.0.1",
    "--port",
    "8788",
    "--inspector-port",
    "0",
    ...extraBindings,
    ...(process.argv.includes("--demo") ? ["--binding", "DEMO_MODE=true"] : []),
  ],
  { stdio: "inherit" },
);
processHandle.on("exit", (code) => {
  process.exitCode = code || 0;
});
process.on("SIGINT", () => processHandle.kill("SIGINT"));
