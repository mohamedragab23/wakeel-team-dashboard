/**
 * Recruitment V2 — girl intake photo uploads (B2).
 *
 * Wiring tests with a fake uploader (never touches Drive): the license
 * fields apply only to motorcycle riders, the personal photo maps to
 * white_background_photo, and a per-file failure is reported without
 * losing the other files.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  allIntakePhotosOk,
  INTAKE_PHOTO_FIELDS,
  intakePhotoDocTypes,
  uploadIntakePhotos,
  type IntakePhotoDocType,
} from './intakeUploads';

type FakeFile = { name: string };
const file = (name: string): FakeFile => ({ name });

describe('intakePhotoDocTypes', () => {
  it('motorcycle riders get all 5 fields, license included', () => {
    assert.deepEqual(intakePhotoDocTypes('موتوسيكل'), [
      'id_card_front',
      'id_card_back',
      'license_front',
      'license_back',
      'white_background_photo',
    ]);
  });
  it('bicycle and rent/installments riders get ID + personal photo only (no license)', () => {
    for (const plan of ['عجلة', 'معهوش وعايز يأجر', 'معهوش وعايز يقسّط'] as const) {
      assert.deepEqual(intakePhotoDocTypes(plan), [
        'id_card_front',
        'id_card_back',
        'white_background_photo',
      ]);
    }
  });
  it('an unknown/missing plan shows no license fields', () => {
    assert.deepEqual(intakePhotoDocTypes(''), ['id_card_front', 'id_card_back', 'white_background_photo']);
    assert.deepEqual(intakePhotoDocTypes(undefined), [
      'id_card_front',
      'id_card_back',
      'white_background_photo',
    ]);
  });
  it('the personal photo maps to white_background_photo (the formal ID-style photo)', () => {
    const personal = INTAKE_PHOTO_FIELDS.find((f) => f.inputKey === 'personalPhoto');
    assert.equal(personal?.docType, 'white_background_photo');
    assert.equal(
      INTAKE_PHOTO_FIELDS.filter((f) => f.docType === 'uniform_selfie').length,
      0,
      'the intake does not collect the uniform selfie — that stays an office paper'
    );
  });
});

describe('uploadIntakePhotos', () => {
  it('uploads each provided file in field order and reports success', async () => {
    const seen: IntakePhotoDocType[] = [];
    const results = await uploadIntakePhotos(
      'c_1',
      { id_card_front: file('id-front.jpg'), white_background_photo: file('personal.jpg') },
      async (candidateId, docType) => {
        assert.equal(candidateId, 'c_1');
        seen.push(docType);
        return { ok: true };
      }
    );
    assert.deepEqual(seen, ['id_card_front', 'white_background_photo']);
    assert.equal(results.length, 2);
    assert.equal(allIntakePhotosOk(results), true);
    assert.deepEqual(
      results.map((r) => r.ok),
      [true, true]
    );
  });
  it('skips files that were not provided (not failures)', async () => {
    const results = await uploadIntakePhotos('c_1', {}, async () => ({}));
    assert.deepEqual(results, []);
    assert.equal(allIntakePhotosOk(results), true);
  });
  it('a per-file failure is reported in Arabic and does not lose the other files', async () => {
    const results = await uploadIntakePhotos(
      'c_1',
      {
        id_card_front: file('id-front.jpg'),
        id_card_back: file('id-back.jpg'),
        white_background_photo: file('personal.jpg'),
      },
      async (_id, docType) => {
        if (docType === 'id_card_back') throw new Error('رفع المستند مرفوض من Drive (403) — فولدر «مستندات المرشحين» لازم يتشارك');
        return { ok: true };
      }
    );
    assert.equal(results.length, 3);
    assert.equal(results[0].ok, true);
    assert.equal(results[1].ok, false);
    assert.match(results[1].error, /403/);
    assert.equal(results[2].ok, true);
    assert.equal(allIntakePhotosOk(results), false);
  });
  it('never throws for a per-file failure — the candidate record is never lost', async () => {
    const results = await uploadIntakePhotos(
      'c_1',
      { id_card_front: file('id-front.jpg') },
      async () => {
        throw new Error('boom');
      }
    );
    assert.equal(results.length, 1);
    assert.equal(results[0].ok, false);
  });
});
