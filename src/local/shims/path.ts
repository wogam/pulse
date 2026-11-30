// node:path for the on-device engine: only join, for paths that are never read (there is no file system).
export const join = (...parts: string[]) => parts.join("/").replace(/\/+/g, "/");
export const resolve = join;
export const basename = (p: string) => p.split("/").pop() ?? "";
export default { join, resolve, basename };
