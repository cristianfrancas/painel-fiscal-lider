import assert from "node:assert/strict";
import { nfseRecentStart, selectRecentNfseDocs } from "../lib/nfse-period.ts";

assert.equal(nfseRecentStart(new Date("2026-12-01T18:00:00Z")), "2026-10-01");
assert.equal(nfseRecentStart(new Date("2027-01-01T18:00:00Z")), "2026-11-01");
assert.equal(nfseRecentStart(new Date("2026-12-01T01:00:00Z")), "2026-09-01");

const note = (accessKey, issueDate) => ({ accessKey, kind: "nfse", issueDate });
const event = (accessKey) => ({ accessKey, kind: "event", issueDate: null });
const documents = [note("old", "2023-11-01"), event("old"), event("new"), note("new", "2026-10-01"), note("missing", null)];
assert.deepEqual(selectRecentNfseDocs(documents, "2026-10-01").map((item) => item.accessKey), ["new", "new"]);
assert.deepEqual(selectRecentNfseDocs([event("known")], "2026-10-01", ["known"]).map((item) => item.accessKey), ["known"]);
console.log("Período NFS-e: dois meses, mudança de ano, documentos e eventos conferidos.");
