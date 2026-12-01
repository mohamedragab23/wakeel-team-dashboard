/**
 * Recruitment V2 — activation rules (pure).
 * Lecture + 1 day, no Friday lectures, Mohamed exception, import-tab
 * confirmation (NO Looker — Mohamed's correction 2026-11-30).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  activationDateError,
  buildActivationRecord,
  buildNotActivatedReason,
  confirmActivationAgainstImport,
  isValidMohamedException,
  lectureDateError,
  riderCodeError,
  type ActivationRecord,
  type MohamedException,
} from './activation';

const MOHAMED = 'admin';
const exc = (over: Partial<MohamedException> = {}): MohamedException => ({
  grantedByUserId: MOHAMED,
  reason: 'محاضرة استثنائية بموافقة محمد',
  ...over,
});

describe('lectureDateError', () => {
  it('rejects Friday lectures (2027-01-01 is a Friday)', () => {
    const err = lectureDateError('2027-01-01');
    assert.ok(err && err.includes('الجمعة'));
  });
  it('accepts a Saturday lecture', () => {
    assert.equal(lectureDateError('2026-11-28'), null);
  });
  it('rejects an invalid date', () => {
    assert.ok(lectureDateError('not-a-date'));
  });
});

describe('activationDateError', () => {
  it('lecture 28 → activation 29 is valid', () => {
    assert.equal(
      activationDateError({
        lectureDateIso: '2026-11-28',
        activationDateIso: '2026-11-29',
        mohamedUserId: MOHAMED,
      }),
      null
    );
  });
  it('same-day activation is rejected', () => {
    const err = activationDateError({
      lectureDateIso: '2026-11-28',
      activationDateIso: '2026-11-28',
      mohamedUserId: MOHAMED,
    });
    assert.ok(err && err.includes('2026-11-29'));
  });
  it('activation two days later is rejected', () => {
    assert.ok(
      activationDateError({
        lectureDateIso: '2026-11-28',
        activationDateIso: '2026-11-30',
        mohamedUserId: MOHAMED,
      })
    );
  });
  it('a valid Mohamed exception permits a different date', () => {
    assert.equal(
      activationDateError({
        lectureDateIso: '2026-11-28',
        activationDateIso: '2026-11-30',
        exception: exc(),
        mohamedUserId: MOHAMED,
      }),
      null
    );
  });
  it('exception from someone else does not permit it', () => {
    assert.ok(
      activationDateError({
        lectureDateIso: '2026-11-28',
        activationDateIso: '2026-11-30',
        exception: exc({ grantedByUserId: 'someone_else' }),
        mohamedUserId: MOHAMED,
      })
    );
  });
  it('exception without a reason does not permit it', () => {
    assert.ok(
      activationDateError({
        lectureDateIso: '2026-11-28',
        activationDateIso: '2026-11-30',
        exception: exc({ reason: '   ' }),
        mohamedUserId: MOHAMED,
      })
    );
  });
});

describe('isValidMohamedException', () => {
  it('valid only with Mohamed’s id and a reason', () => {
    assert.equal(isValidMohamedException(exc(), MOHAMED), true);
    assert.equal(isValidMohamedException(null, MOHAMED), false);
    assert.equal(isValidMohamedException(exc({ grantedByUserId: 'x' }), MOHAMED), false);
    assert.equal(isValidMohamedException(exc({ reason: '' }), MOHAMED), false);
    assert.equal(isValidMohamedException(exc(), ''), false);
  });
});

describe('riderCodeError', () => {
  it('requires a numeric rider code (existing rule, reused)', () => {
    assert.ok(riderCodeError(''));
    assert.ok(riderCodeError('ABC123'));
    assert.equal(riderCodeError('652049'), null);
    assert.equal(riderCodeError(' 652049 '), null);
  });
});

describe('buildActivationRecord', () => {
  const base = {
    candidateId: 'cand_1',
    lectureDateIso: '2026-11-28',
    activationDateIso: '2026-11-29',
    riderCode: '652049',
    mohamedUserId: MOHAMED,
  };
  it('builds a pending_import record', () => {
    const res = buildActivationRecord(base);
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.record.status, 'pending_import');
    assert.equal(res.record.importConfirmed, false);
    assert.equal(res.record.riderCode, '652049');
    assert.equal(res.record.exception, null);
  });
  it('rejects a Friday lecture', () => {
    const res = buildActivationRecord({ ...base, lectureDateIso: '2027-01-01', activationDateIso: '2027-01-02' });
    assert.equal(res.ok, false);
  });
  it('rejects a bad rider code — never invents one', () => {
    const res = buildActivationRecord({ ...base, riderCode: 'NOPE' });
    assert.equal(res.ok, false);
  });
  it('rejects a missing candidate id', () => {
    const res = buildActivationRecord({ ...base, candidateId: '  ' });
    assert.equal(res.ok, false);
  });
});

describe('confirmActivationAgainstImport', () => {
  const build = (): ActivationRecord => {
    const res = buildActivationRecord({
      candidateId: 'cand_1',
      lectureDateIso: '2026-11-28',
      activationDateIso: '2026-11-29',
      riderCode: '652049',
      mohamedUserId: MOHAMED,
    });
    assert.equal(res.ok, true);
    if (!res.ok) throw new Error('setup failed');
    return res.record;
  };
  const evidence = {
    confirmedByUserId: 'mgr_alex',
    confirmedAtIso: '2026-11-29T10:00:00.000Z',
    riderCode: '652049',
    importSheetRow: 42,
    importSheetTitle: 'الطيارين_المفعلين_طلبات',
  };
  it('confirms once the import row matches the record code', () => {
    const done = confirmActivationAgainstImport(build(), evidence);
    assert.equal(done.status, 'confirmed');
    assert.equal(done.importConfirmed, true);
    assert.equal(done.confirmedByUserId, 'mgr_alex');
    assert.equal(done.importSheetRow, 42);
    assert.equal(done.importSheetTitle, 'الطيارين_المفعلين_طلبات');
  });
  it('rejects a confirmation whose code does not match the record', () => {
    assert.throws(() =>
      confirmActivationAgainstImport(build(), { ...evidence, riderCode: '9999999' })
    );
  });
  it('rejects a bad import row reference', () => {
    assert.throws(() =>
      confirmActivationAgainstImport(build(), { ...evidence, importSheetRow: 1 })
    );
    assert.throws(() =>
      confirmActivationAgainstImport(build(), { ...evidence, importSheetTitle: '  ' })
    );
  });
  it('confirming twice is idempotent', () => {
    const once = confirmActivationAgainstImport(build(), evidence);
    const twice = confirmActivationAgainstImport(once, {
      ...evidence,
      confirmedByUserId: 'someone_else',
      confirmedAtIso: '2026-11-29T11:00:00.000Z',
    });
    assert.equal(twice, once);
    assert.equal(twice.confirmedByUserId, 'mgr_alex');
  });
  it('throws without a confirmer or a bad date', () => {
    assert.throws(() =>
      confirmActivationAgainstImport(build(), {
        ...evidence,
        confirmedByUserId: '  ',
      })
    );
    assert.throws(() =>
      confirmActivationAgainstImport(build(), {
        ...evidence,
        confirmedAtIso: 'bad',
      })
    );
  });
});

describe('buildNotActivatedReason (P2-13)', () => {
  it('names the missing lecture attendance for not_attended', () => {
    assert.match(
      buildNotActivatedReason('not_attended', ''),
      /لم يُؤكَّد حضور المحاضرة/
    );
  });
  it('stores the import-tab error verbatim for import_not_found', () => {
    const detail =
      'الطيار مش موجود في تاب الاستيراد «الطيارين_المفعلين_طلبات» — تأكد إنه اتفعّل فعلاً';
    assert.equal(buildNotActivatedReason('import_not_found', detail), detail);
  });
  it('falls back to a default message when the import detail is empty', () => {
    assert.match(
      buildNotActivatedReason('import_not_found', '   '),
      /تاب الاستيراد/
    );
  });
  it('stores the validation error verbatim for validation failures', () => {
    const detail = 'تاريخ التفعيل يجب أن يكون اليوم التالي للمحاضرة';
    assert.equal(buildNotActivatedReason('validation', detail), detail);
  });
  it('falls back to a default message when the validation detail is empty', () => {
    assert.match(buildNotActivatedReason('validation', ''), /لم يتم التفعيل/);
  });
});
