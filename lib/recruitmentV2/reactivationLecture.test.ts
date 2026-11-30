/**
 * Recruitment V2 — lecture + activation for REACTIVATED riders (pure).
 *
 * Mohamed's decision 2026-12-01 00:03 ("اه بيعيد المحاضرة"): a reactivated
 * rider REPEATS the lecture. Registering takes no papers checklist —
 * papers were already submitted at first hiring — but the date rules are
 * the same as a new rider (valid date, no Friday).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  canConfirmReactivationActivation,
  confirmReactivationAttendance,
  reactivationLectureStatus,
  registerReactivationLecture,
} from './reactivationLecture';

describe('registerReactivationLecture', () => {
  it('registers a valid non-Friday lecture without any papers gate', () => {
    // 2026-12-07 is a Monday — no checklist is even accepted as input.
    const r = registerReactivationLecture({
      reactivationId: 're_1',
      lectureDateIso: '2026-12-07',
    });
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.lecture.lectureDateIso, '2026-12-07');
  });
  it('rejects a Friday lecture for a reactivation too', () => {
    // 2027-01-01 is a Friday.
    const r = registerReactivationLecture({
      reactivationId: 're_1',
      lectureDateIso: '2027-01-01',
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, /الجمعة/);
  });
  it('rejects an invalid date and a missing id', () => {
    assert.equal(
      registerReactivationLecture({ reactivationId: 're_1', lectureDateIso: '2026-13-40' }).ok,
      false
    );
    assert.equal(
      registerReactivationLecture({ reactivationId: '', lectureDateIso: '2026-12-07' }).ok,
      false
    );
  });
});

describe('confirmReactivationAttendance', () => {
  it('confirms attendance on a valid date', () => {
    const r = confirmReactivationAttendance({
      reactivationId: 're_1',
      lectureDateIso: '2026-12-07',
      attended: true,
    });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.attendance.attended, true);
      assert.equal(r.attendance.absenceReason, null);
    }
  });
  it('absence requires a written reason', () => {
    const noReason = confirmReactivationAttendance({
      reactivationId: 're_1',
      lectureDateIso: '2026-12-07',
      attended: false,
    });
    assert.equal(noReason.ok, false);
    const withReason = confirmReactivationAttendance({
      reactivationId: 're_1',
      lectureDateIso: '2026-12-07',
      attended: false,
      absenceReason: 'مرض',
    });
    assert.equal(withReason.ok, true);
    if (withReason.ok) assert.equal(withReason.attendance.absenceReason, 'مرض');
  });
  it('rejects attendance on a Friday date', () => {
    const r = confirmReactivationAttendance({
      reactivationId: 're_1',
      lectureDateIso: '2027-01-01',
      attended: true,
    });
    assert.equal(r.ok, false);
  });
});

describe('reactivationLectureStatus', () => {
  it('derives not_registered / registered / attended / absent', () => {
    assert.equal(
      reactivationLectureStatus({ lectureDateIso: '', lectureAttendance: '' }),
      'not_registered'
    );
    assert.equal(
      reactivationLectureStatus({ lectureDateIso: '2026-12-07', lectureAttendance: '' }),
      'registered'
    );
    assert.equal(
      reactivationLectureStatus({ lectureDateIso: '2026-12-07', lectureAttendance: 'حاضر' }),
      'attended'
    );
    assert.equal(
      reactivationLectureStatus({ lectureDateIso: '2026-12-07', lectureAttendance: 'غائب' }),
      'absent'
    );
  });
});

describe('canConfirmReactivationActivation', () => {
  const attended = {
    lectureDateIso: '2026-12-07',
    lectureAttendance: 'حاضر',
    activationConfirmed: false,
  };
  it('allows confirmation after attendance', () => {
    assert.equal(canConfirmReactivationActivation(attended).ok, true);
  });
  it('blocks confirmation without a registered lecture', () => {
    const r = canConfirmReactivationActivation({
      lectureDateIso: '',
      lectureAttendance: '',
      activationConfirmed: false,
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, /تسجيل محاضرة/);
  });
  it('blocks confirmation when the lecture is registered but unattended', () => {
    const r = canConfirmReactivationActivation({
      lectureDateIso: '2026-12-07',
      lectureAttendance: '',
      activationConfirmed: false,
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, /حضور المحاضرة/);
  });
  it('blocks confirmation after an absence (needs a new lecture)', () => {
    const r = canConfirmReactivationActivation({
      lectureDateIso: '2026-12-07',
      lectureAttendance: 'غائب',
      activationConfirmed: false,
    });
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, /محاضرة جديدة/);
  });
  it('blocks a second confirmation', () => {
    const r = canConfirmReactivationActivation({ ...attended, activationConfirmed: true });
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.error, /مفعَّلة بالفعل/);
  });
});
