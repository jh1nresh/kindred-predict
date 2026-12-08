import module from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(__dirname, "..", "src");
const NEXT_SERVER_SHIM_URL = pathToFileURL(
  path.join(__dirname, "next-server-shim.mjs")
).href;
const ANCHOR_CORE_SHIM_URL = pathToFileURL(
  path.join(__dirname, "anchor-core-shim.mjs")
).href;

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") {
      return {
        shortCircuit: true,
        url: NEXT_SERVER_SHIM_URL,
      };
    }
    if (
      specifier === "@anchor-lang/core" &&
      context.parentURL !== ANCHOR_CORE_SHIM_URL
    ) {
      return {
        shortCircuit: true,
        url: ANCHOR_CORE_SHIM_URL,
      };
    }
    if (specifier.startsWith("@/")) {
      const basePath = path.join(SRC_ROOT, specifier.slice(2));
      for (const candidate of [
        basePath,
        `${basePath}.ts`,
        `${basePath}.tsx`,
        path.join(basePath, "index.ts"),
      ]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return {
            shortCircuit: true,
            url: pathToFileURL(candidate).href,
          };
        }
      }
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file://") &&
      !path.extname(specifier)
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const basePath = path.resolve(parentDir, specifier);
      for (const candidate of [
        `${basePath}.ts`,
        `${basePath}.tsx`,
        path.join(basePath, "index.ts"),
      ]) {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return {
            shortCircuit: true,
            url: pathToFileURL(candidate).href,
          };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});
