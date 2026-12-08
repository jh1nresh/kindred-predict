// Re-export CJS exports from @anchor-lang/core needed by @pm-amm/sdk under Node 22 ESM.
import { createRequire } from "node:module";

const anchorCore = createRequire(import.meta.url)("@anchor-lang/core");

export const BN = anchorCore.BN;
export const Program = anchorCore.Program;
export default anchorCore;
