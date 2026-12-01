import assert from "node:assert/strict";
import { compareNfseWithSf1 } from "../lib/nfse-sf1-comparison.ts";

const note = { id: "0101:1", invoiceNumber: "000123", supplierCnpj: "12345678000190",
  issueDate: "2026-11-30", amountCents: 10000, canceled: 0 };
const header = { branch: "0101", invoice: "123", series: "NFS", issueDate: "2026-11-30",
  entryDate: "2026-12-01", accessKey: "", totalValue: 100, deleted: false,
  supplierTaxId: "12.345.678/0001-90", classified: true, itemCount: 1, preInvoiceItems: 0 };
const status = (n, rows) => compareNfseWithSf1([n], rows)[0];
assert.equal(status(note, [header]).status, "booked");
assert.equal(status(note, [{ ...header, issueDate: "20261130" }]).status, "booked");
assert.equal(status(note, [{ ...header, issueDate: "30/11/2026" }]).status, "booked");
assert.equal(status(note, []).status, "unbooked");
assert.equal(status(note, [{ ...header, totalValue: 110 }]).status, "review");
assert.equal(status(note, [{ ...header, classified: false }]).status, "review");
assert.equal(status(note, [{ ...header, issueDate: "2026-11-29" }]).status, "review");
assert.equal(status(note, [{ ...header, supplierTaxId: "" }]).status, "review");
assert.equal(status(note, [header, { ...header, series: "A" }]).status, "review");
assert.equal(status({ ...note, supplierCnpj: null }, []).status, "review");
assert.equal(compareNfseWithSf1([{ ...note, canceled: 1 }], [header]).length, 0);
console.log("NFS-e/SF1: correspondência forte, divergência, duplicidade e dados ausentes conferidos.");
