// @ts-check
// A release on the server installs the web app's packages only, so the workspace packages the page imports from source
// (`@kasor/sdk`, `@kasor/service`) have no `node_modules` of their own there. Their imports are found from the web
// app instead, as its build finds them.
const web = new URL("../../package.json", import.meta.url).href;
const inside = new URL(".", web).href;

/** @type {import("node:module").ResolveHook} */
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context);
  } catch (error) {
    const bare = !/^(\.|\/|[a-z]+:)/i.test(specifier);
    const missing = error instanceof Error && "code" in error && error.code === "ERR_MODULE_NOT_FOUND";
    if (!bare || !missing || context.parentURL?.startsWith(inside)) throw error;
    return next(specifier, { ...context, parentURL: web });
  }
}
