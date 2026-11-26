import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Resolve extensionless relative imports to .ts, so the stub can import
// hypher-web/shared directly and run it with Node's built-in type stripping.
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (error) {
    if (/^\.\.?\//.test(specifier) && !/\.[cm]?[jt]s$/.test(specifier)) {
      return await next(`${specifier}.ts`, context);
    }
    throw error;
  }
}

let tsPromise = null;
async function loadTypeScript() {
  if (!tsPromise) {
    tsPromise = import("typescript").then((mod) => mod.default ?? mod);
  }
  return tsPromise;
}

// hypher-web/shared is ESM TypeScript; use Node 22+'s native type stripping when present,
// and fall back to TypeScript transpileModule on Node 20 LTS.
export async function load(url, context, next) {
  if (url.endsWith(".ts")) {
    if (process.features?.typescript) {
      return await next(url, { ...context, format: "module-typescript" });
    }
    const ts = await loadTypeScript();
    const filePath = fileURLToPath(url);
    const source = readFileSync(filePath, "utf8");
    const { outputText } = ts.transpileModule(source, {
      fileName: filePath,
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
      },
    });
    return { format: "module", source: outputText, shortCircuit: true };
  }
  return await next(url, context);
}
