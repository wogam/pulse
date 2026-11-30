// node:fs for the on-device engine: there are no files beside the app (avatar.ts looks for a public/ photo).
export const existsSync = (_path: string) => false;
export default { existsSync };
