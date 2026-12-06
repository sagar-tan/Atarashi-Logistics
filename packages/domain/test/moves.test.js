import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as domain from '../src/index.js';
import {
  createMoveSchema,
  moveCrewSchema,
  moveEstimateRequestSchema,
  moveItemCatalog,
  moveQuoteSchema,
} from '../src/index.js';

const location = (overrides = {}) => ({ address: '14th Main, 4th Cross, Indiranagar', floor: 2, access: 'lift', ...overrides });

const estimate = (overrides = {}) => ({
  city_id: 'greater_noida',
  pickup: location(),
  drop: location({ address: 'Flat 402, Lakeside, Bellandur' }),
  items: [{ item_id: 'h_sofa_2', quantity: 1 }],
  move_date: '2026-12-10',
  packing: 'none',
  unpacking: false,
  carpentry: false,
  ...overrides,
});

test('every runtime export of index.js is declared in index.d.ts', () => {
  const dts = readFileSync(new URL('../src/index.d.ts', import.meta.url), 'utf8');
  for (const name of Object.keys(domain)) {
    assert.match(dts, new RegExp(`export declare (const|function) ${name}\\b`), `${name} is missing from index.d.ts`);
  }
});

test('move estimate accepts a valid request', () => {
  assert.equal(moveEstimateRequestSchema.safeParse(estimate()).success, true);
});

test('move estimate rejects unknown items, duplicates, zero quantity and bad floors', () => {
  assert.equal(moveEstimateRequestSchema.safeParse(estimate({ items: [{ item_id: 'piano', quantity: 1 }] })).success, false);
  assert.equal(
    moveEstimateRequestSchema.safeParse(
      estimate({ items: [{ item_id: 'h_tv', quantity: 1 }, { item_id: 'h_tv', quantity: 2 }] })
    ).success,
    false
  );
  assert.equal(moveEstimateRequestSchema.safeParse(estimate({ items: [{ item_id: 'h_tv', quantity: 0 }] })).success, false);
  assert.equal(moveEstimateRequestSchema.safeParse(estimate({ items: [] })).success, false);
  assert.equal(moveEstimateRequestSchema.safeParse(estimate({ pickup: location({ floor: 6 }) })).success, false);
  // "Ground floor" access with a non-zero floor is contradictory.
  assert.equal(
    moveEstimateRequestSchema.safeParse(estimate({ pickup: location({ access: 'ground_floor', floor: 2 }) })).success,
    false
  );
  assert.equal(moveEstimateRequestSchema.safeParse(estimate({ move_date: '10/12/2026' })).success, false);
});

test('create move needs a listed slot and has no fare field', () => {
  const ok = { ...estimate(), slot_start_hour: 9, payment_method: 'cash' };
  assert.equal(createMoveSchema.safeParse(ok).success, true);
  assert.equal(createMoveSchema.safeParse({ ...ok, slot_start_hour: 22 }).success, false);
  assert.equal(createMoveSchema.safeParse({ ...ok, payment_method: 'card' }).success, false);
  assert.equal(createMoveSchema.safeParse({ ...ok, city_id: 'Greater Noida' }).success, false);
  const { payment_method: _omit, ...noMethod } = ok;
  assert.equal(createMoveSchema.safeParse(noMethod).success, false);
  const parsed = createMoveSchema.parse({ ...ok, total_paise: 1 });
  assert.equal('total_paise' in parsed, false);
});

test('catalog ids are unique', () => {
  assert.equal(new Set(moveItemCatalog.map((i) => i.id)).size, moveItemCatalog.length);
});

test('admin quote and crew inputs are validated', () => {
  assert.equal(moveQuoteSchema.safeParse({ quote_paise: 450000 }).success, true);
  assert.equal(moveQuoteSchema.safeParse({ quote_paise: 450000, booking_amount_paise: 0 }).success, true);
  assert.equal(moveQuoteSchema.safeParse({ quote_paise: 4500.5 }).success, false);
  assert.equal(moveQuoteSchema.safeParse({ quote_paise: 450000, booking_amount_paise: -1 }).success, false);
  assert.equal(moveCrewSchema.parse({ crew_name: 'Team Ravi', crew_phone: '98450 12345' }).crew_phone, '9845012345');
  assert.equal(moveCrewSchema.safeParse({ crew_name: 'Team Ravi', crew_phone: '12345' }).success, false);
});
