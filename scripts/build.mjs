import { build as viteBuild } from "vite";
import { build as bundle } from "esbuild";
import { writeFile } from "node:fs/promises";
const version = new Date().toISOString();
process.env.VITE_APP_BUILD = version;
await viteBuild();
const nodeCryptoBridge = {
  name: "node-crypto-esm-bridge",
  setup(build) {
    build.onResolve({ filter: /^(?:node:)?crypto$/ }, (args) => {
      if (args.namespace === "node-crypto-bridge") {
        return { path: "node:crypto", external: true };
      }
      return { path: "node:crypto", namespace: "node-crypto-bridge" };
    });
    build.onLoad({ filter: /.*/, namespace: "node-crypto-bridge" }, () => ({
      contents: `import * as c from "node:crypto"; export default c; export * from "node:crypto";`,
      loader: "js",
    }));
  },
};
await bundle({
  entryPoints: ["server/worker.mjs"],
  outfile: "dist/_worker.js",
  bundle: true,
  format: "esm",
  platform: "neutral",
  mainFields: ["module", "main"],
  target: "es2022",
  plugins: [nodeCryptoBridge],
  minify: true,
});
await writeFile(
  "dist/_routes.json",
  JSON.stringify({ version: 1, include: ["/api/*"], exclude: [] }, null, 2),
);
console.log("Frontend and Pages API built.");
await writeFile("dist/version.json", JSON.stringify({ version }));
