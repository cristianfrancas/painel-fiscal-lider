import assert from "node:assert/strict";
import test from "node:test";
import { PORTAL_MODULES, parsePortalAccess } from "../lib/portal-access.ts";

const legacy = {
  fiscalAccess: true, adjustmentAccess: false, toolboxAccess: false,
  crmAccess: false, crmModalitiesAccess: false, crmBranches: [],
  transfersAccess: false, orderInvoiceAccess: false, xmlAccess: false,
};

test("a nova permissão começa desligada sem apagar os acessos salvos", () => {
  const existing = Object.fromEntries(PORTAL_MODULES.filter(({ key }) => key !== "atualizarSft" && key !== "monitor")
    .map(({ key }) => [key, key === "apuracao"]));
  const access = parsePortalAccess(JSON.stringify({ modules: existing, branchCodes: null }), legacy);
  assert.equal(access.modules.apuracao, true);
  assert.equal(access.modules.atualizarSft, false);
  assert.equal(access.modules.monitor, false);
});

test("a permissão pode ser concedida sem liberar outras funções", () => {
  const modules = Object.fromEntries(PORTAL_MODULES.map(({ key }) => [key, key === "atualizarSft"]));
  const access = parsePortalAccess(JSON.stringify({ modules, branchCodes: ["0108"] }), legacy);
  assert.equal(access.modules.atualizarSft, true);
  assert.equal(access.modules.apuracao, false);
  assert.deepEqual(access.branchCodes, ["0108"]);
});
