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

// hypher-web/shared is ESM TypeScript; say so, instead of letting Node guess.
export async function load(url, context, next) {
  if (url.endsWith(".ts")) return await next(url, { ...context, format: "module-typescript" });
  return await next(url, context);
}
