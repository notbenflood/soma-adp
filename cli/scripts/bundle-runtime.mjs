import { fileURLToPath } from "node:url";
import { bundleRuntime } from "../../server/scripts/bundle-runtime.mjs";

// The npm artifact is staged with its dependency closure at release time.
// Local source deployments need module-aware resolution for workspace-owned
// external dependencies too; reuse the server's location-preserving bundler.
const summary = await bundleRuntime({
  entry: fileURLToPath(new URL("../src/index.ts", import.meta.url)),
  outdir: fileURLToPath(new URL("../dist-runtime", import.meta.url)),
});
console.log(`[cli-runtime] ${summary.inputs} inputs -> ${summary.chunks} chunks: ${summary.outfile}`);
