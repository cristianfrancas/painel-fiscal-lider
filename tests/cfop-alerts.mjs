import assert from "node:assert/strict";
import { getCfopAlert } from "../lib/cfop-alerts.ts";

const check = (cfop, direction, icms) => getCfopAlert({ cfop, direction, icms });

assert.equal(check("1933", "Entradas", 492)?.code, "servico-iss");
assert.equal(check("1556", "Entradas", 100)?.code, "uso-consumo");
assert.equal(check("2407", "Entradas", 100)?.code, "uso-consumo");
assert.equal(check("5405", "Saídas", 100)?.code, "st-substituido");
assert.equal(check("5949", "Saídas", 100)?.code, "cfop-generico");
assert.equal(check("299", "Entradas", 100)?.code, "cfop-invalido");
assert.equal(check("5102", "Entradas", 100)?.code, "cfop-invalido");
assert.equal(check("1102", "Entradas", 100), null);
assert.equal(check("1933", "Entradas", 0), null);
assert.equal(check("5405", "Saídas", 0), null);
