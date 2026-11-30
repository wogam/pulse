// pg for the on-device engine: PGlite is the database, so there is no pool. `instanceof pg.Pool` stays false
// (worker.ts) and the type parsers are PGlite's own (see ../db.ts).
class Pool {}
const types = { setTypeParser(_oid: number, _parse: (v: string) => unknown) {} };
export default { Pool, types };
export { Pool, types };
