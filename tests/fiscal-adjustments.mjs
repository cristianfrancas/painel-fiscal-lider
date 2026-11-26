import assert from 'node:assert/strict';
import { fiscalAdjustmentParticipants, simulateFiscalAdjustments } from '../lib/fiscal-adjustments.ts';

const branch = (code, resultado, saidas) => ({ code, name: code, entradas: 50000, saidas, resultado });
const withLondrina = [branch('0101', 10000, 100000), branch('0112', 0, 0), branch('0102', -20000, 100000)];
assert.deepEqual(fiscalAdjustmentParticipants(withLondrina).map((row) => row.code), ['0101', '0102']);
assert.equal(simulateFiscalAdjustments(fiscalAdjustmentParticipants(withLondrina)).status, 'simulated');
const balanced = simulateFiscalAdjustments([
  branch('CURITIBA', 10000, 100000),
  branch('JOINVILLE', -20000, 200000),
  branch('ITAJAI', -20000, 100000),
]);
assert.equal(balanced.status, 'simulated');
assert.equal(balanced.source.code, 'CURITIBA');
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
