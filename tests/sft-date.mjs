import assert from "node:assert/strict";
import { hasSftDate } from "../lib/sft-date.ts";

for (const empty of ["", " ", "//", " / / ", "  //  "]) {
  assert.equal(hasSftDate(empty), false, `${JSON.stringify(empty)} deve ser uma data vazia`);
}
assert.equal(hasSftDate("01/10/2026"), true);
assert.equal(hasSftDate("2026-10-01"), true);
