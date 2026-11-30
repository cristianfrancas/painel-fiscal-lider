import assert from 'node:assert/strict';
import { simulateFiscalAdjustments } from '../lib/fiscal-adjustments.ts';

const branch = (code, resultado, saidas) => ({ code, name: code, entradas: 50000, saidas, resultado });
const withLondrina = [branch('0108', 10000, 100000), branch('0112', 11000, 50000), branch('0102', -30000, 100000)];
const withLondrinaResult = simulateFiscalAdjustments(withLondrina);
assert.equal(withLondrinaResult.status, 'simulated');
assert.deepEqual(withLondrinaResult.sources.map((row) => row.code), ['0108', '0112']);
assert.equal(withLondrinaResult.rows.length, 3);
assert.equal(withLondrinaResult.transfers.length, 2);
assert.equal(withLondrinaResult.transfers.reduce((sum, transfer) => sum + transfer.amount, 0), withLondrinaResult.outgoingAdjustment);
assert.ok(withLondrinaResult.rows.every((row) => row.simulatedResult < 0));
const twoDestinations = simulateFiscalAdjustments([
  branch('0108', 10000, 100000), branch('0112', 11000, 50000),
  branch('0102', -20000, 100000), branch('0103', -20000, 200000),
]);
assert.equal(twoDestinations.status, 'simulated');
assert.deepEqual(twoDestinations.sources.map((row) => row.code), ['0108', '0112']);
for (const source of twoDestinations.sources) {
  assert.equal(twoDestinations.transfers.filter((transfer) => transfer.source.code === source.code)
    .reduce((sum, transfer) => sum + transfer.amount, 0), -source.adjustment);
}
for (const destination of twoDestinations.rows.filter((row) => !['0108', '0112'].includes(row.code))) {
  assert.equal(twoDestinations.transfers.filter((transfer) => transfer.destination.code === destination.code)
    .reduce((sum, transfer) => sum + transfer.amount, 0), destination.adjustment);
}
const balanced = simulateFiscalAdjustments([
  branch('CURITIBA', 10000, 100000),
  branch('JOINVILLE', -20000, 200000),
  branch('ITAJAI', -20000, 100000),
]);
assert.equal(balanced.status, 'simulated');
assert.equal(balanced.sources[0].code, 'CURITIBA');
assert.equal(balanced.totalPayable, 30000);
assert.equal(balanced.rows.reduce((sum, row) => sum + row.simulatedResult, 0), -30000);
assert.ok(balanced.rows.every((row) => row.simulatedResult < 0));
assert.equal(balanced.rows.reduce((sum, row) => sum + row.adjustment, 0), 0);
assert.equal(balanced.outgoingAdjustment, 17500);
assert.equal(balanced.beyondAvailableCredit, 7500);
assert.equal(balanced.reverseAdjustments.length, 0);

const reverse = simulateFiscalAdjustments([
  branch('CURITIBA', 10000, 100000),
  branch('JOINVILLE', -1000, 100000),
  branch('ITAJAI', -30000, 100000),
]);
assert.equal(reverse.status, 'simulated');
assert.equal(reverse.reverseAdjustments.length, 1);
assert.equal(reverse.reverseAdjustments[0].code, 'JOINVILLE');
assert.equal(reverse.rows.reduce((sum, row) => sum + row.adjustment, 0), 0);

assert.equal(simulateFiscalAdjustments([branch('CURITIBA', 10000, 100000), branch('ITAJAI', -5000, 100000)]).status, 'blocked');
assert.equal(simulateFiscalAdjustments([branch('CURITIBA', 10000, 100000), branch('ITAJAI', null, 100000)]).status, 'blocked');
assert.equal(simulateFiscalAdjustments([branch('CURITIBA', 10000, 0), branch('ITAJAI', -20000, 100000)]).status, 'blocked');

const cents = simulateFiscalAdjustments([branch('CURITIBA', 1, 1), branch('JOINVILLE', -4, 2), branch('ITAJAI', -3, 3)]);
assert.equal(cents.status, 'simulated');
assert.deepEqual(cents.rows.map((row) => row.payableShare), [2, 2, 2]);
