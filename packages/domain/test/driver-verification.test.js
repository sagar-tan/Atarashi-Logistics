import test from 'node:test';
import assert from 'node:assert/strict';
import {
  driverVerificationSubmitSchema,
  driverVerificationRejectSchema,
  vehicleRegistrationSchema,
  drivingLicenceNumberSchema,
  isoDateSchema,
} from '../src/index.js';

const valid = {
  full_name: 'Suresh Kumar',
  aadhaar_number: '2345 6789 0123',
  aadhaar_front_path: 'd1/aadhaar_front-a.jpg',
  aadhaar_back_path: 'd1/aadhaar_back-b.jpg',
  driving_licence_number: 'HR-06 19850034761',
  driving_licence_expiry: '2035-06-30',
  licence_front_path: 'd1/licence_front-c.jpg',
  licence_back_path: 'd1/licence_back-d.jpg',
  vehicle_type: 'bike',
  vehicle_registration_number: 'KA 01 AB 1234',
};

test('vehicleRegistrationSchema normalises and validates Indian plates', () => {
  assert.equal(vehicleRegistrationSchema.parse('ka-01-ab-1234'), 'KA01AB1234');
  assert.equal(vehicleRegistrationSchema.parse('DL 3C AB 1234'), 'DL3CAB1234');
  assert.equal(vehicleRegistrationSchema.parse('22 BH 1234 AA'), '22BH1234AA');
  for (const bad of ['', 'HELLO', '1234', 'KA01AB12345']) {
    assert.throws(() => vehicleRegistrationSchema.parse(bad), `expected ${bad} to fail`);
  }
});

test('driverVerificationSubmitSchema accepts a valid submission and strips Aadhaar spaces', () => {
  const parsed = driverVerificationSubmitSchema.parse(valid);
  assert.equal(parsed.aadhaar_number, '234567890123');
  assert.equal(parsed.vehicle_registration_number, 'KA01AB1234');
});

test('driverVerificationSubmitSchema rejects bad Aadhaar numbers', () => {
  for (const aadhaar_number of ['123456789012', '23456789012', '2345678901234', 'abcd efgh ijkl']) {
    assert.equal(driverVerificationSubmitSchema.safeParse({ ...valid, aadhaar_number }).success, false);
  }
});

test('driving licence number and expiry are validated', () => {
  assert.equal(drivingLicenceNumberSchema.parse('hr-06 19850034761'), 'HR0619850034761');
  assert.equal(drivingLicenceNumberSchema.parse('DL0420110149646'), 'DL0420110149646');
  for (const bad of ['', '1234567890', 'HR06', 'H10619850034761']) {
    assert.equal(drivingLicenceNumberSchema.safeParse(bad).success, false, `expected ${bad} to fail`);
  }
  assert.equal(isoDateSchema.safeParse('2030-02-28').success, true);
  for (const bad of ['2030-02-30', '30-12-2030', '2030/12/30', '']) {
    assert.equal(isoDateSchema.safeParse(bad).success, false, `expected ${bad} to fail`);
  }
  const { licence_front_path: _omit, ...noLicence } = valid;
  assert.equal(driverVerificationSubmitSchema.safeParse(noLicence).success, false);
});

test('driverVerificationRejectSchema requires a real reason', () => {
  assert.equal(driverVerificationRejectSchema.safeParse({ reason: '' }).success, false);
  assert.equal(driverVerificationRejectSchema.safeParse({ reason: '   no  ' }).success, false);
  assert.equal(driverVerificationRejectSchema.safeParse({ reason: 'Photo is blurry' }).success, true);
});
