/**
 * Recruitment V2 — vehicle plan values + derivation (B1).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isKnownVehiclePlan,
  normalizeVehiclePlan,
  VEHICLE_PLAN_VALUES,
  vehicleTypeForPlan,
} from './vehiclePlan';

describe('VEHICLE_PLAN_VALUES', () => {
  it('has exactly the 4 intake options, in order', () => {
    assert.deepEqual([...VEHICLE_PLAN_VALUES], [
      'موتوسيكل',
      'عجلة',
      'معهوش وعايز يأجر',
      'معهوش وعايز يقسّط',
    ]);
  });
});

describe('normalizeVehiclePlan / isKnownVehiclePlan', () => {
  it('keeps the 4 known values and trims whitespace', () => {
    assert.equal(normalizeVehiclePlan('  عجلة '), 'عجلة');
    assert.equal(isKnownVehiclePlan('معهوش وعايز يقسّط'), true);
  });
  it('unknown, empty, or non-string values normalize to empty', () => {
    for (const v of ['', '   ', 'طيارة', 'motorcycle', undefined, null, 42]) {
      assert.equal(normalizeVehiclePlan(v), '');
      assert.equal(isKnownVehiclePlan(v), false);
    }
  });
});

describe('vehicleTypeForPlan', () => {
  it('maps owned vehicles to their vehicleType', () => {
    assert.equal(vehicleTypeForPlan('موتوسيكل'), 'موتوسيكل');
    assert.equal(vehicleTypeForPlan('عجلة'), 'عجلة');
  });
  it('rent/installments riders have no vehicle yet — empty, not motorcycle', () => {
    assert.equal(vehicleTypeForPlan('معهوش وعايز يأجر'), '');
    assert.equal(vehicleTypeForPlan('معهوش وعايز يقسّط'), '');
    assert.equal(vehicleTypeForPlan(''), '');
    assert.equal(vehicleTypeForPlan(undefined), '');
  });
});
