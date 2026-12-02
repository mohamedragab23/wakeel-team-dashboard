/**
 * filterCandidates search normalization (walkthrough 2026-12-01, Fix 3).
 *
 * The old `q` match was raw `.toLowerCase().includes(q)` on the name and
 * `.includes(q)` on the stored phone — so a phone typed WITH its leading
 * zero never matched (Sheets stores it without the zero) and name search
 * was not Arabic-insensitive (أحمد ≠ احمد).
 *
 * Girl-path proof: there is NO structural exclusion of girl-created rows
 * in this path — buildIntakeCandidate builds rows via defaultCandidateFields
 * with pipelineStatus 'active' (lib/recruitmentV2/intake.ts) and
 * rowToCandidate falls back to 'active' (lib/recruitment/recruitmentSheetParser.ts).
 * The test below builds a real girl-intake row, parses it, and asserts the
 * list search finds it by name and by phone with the leading zero.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { filterCandidates } from '@/lib/recruitment/recruitmentService';
import type { Candidate } from '@/lib/recruitment/types';
import { buildIntakeCandidate } from '@/lib/recruitmentV2/intake';
import { rowToCandidate } from '@/lib/recruitment/recruitmentSheetParser';

function makeCandidate(partial: Partial<Candidate> & { fullName: string; phone: string }): Candidate {
  return {
    id: 'c_test',
    sheetRow: 2,
    fullName: partial.fullName,
    phone: partial.phone,
    jobAd: partial.jobAd ?? '',
    appliedDate: '',
    contactStatus: 'لم يتم التواصل',
    contactDate: '',
    assignedManager: '',
    lectureAttendance: 'لم يحضر',
    lectureDate: '',
    activationStatus: 'غير مفعل',
    activationDate: '',
    equipmentStatus: 'لم يستلم',
    equipmentDate: '',
    notes: '',
    pipelineStatus: 'active',
    previousEndDate: '',
    interestLoggedAt: '',
    isLegacy: false,
    createdAt: '',
    updatedAt: '',
    createdBy: '',
    vehicleType: 'موتوسيكل',
    workedBefore: 'لا',
    governorate: 'الإسكندرية',
    zone: 'الإسكندرية',
    hiringDecision: 'قيد المراجعة',
    notHiredReason: '',
    lecturePlannedDate: '',
    lectureConfirmed: 'غير مؤكد',
    activationConfirmed: 'غير مؤكد',
    equipmentNotReceivedReason: '',
    equipmentExpectedDate: '',
    dataSource: 'direct',
    assignedSupervisorCode: '',
    assignmentStatus: 'غير محدد',
    finalAssignedSupervisorCode: '',
    assignedAt: '',
    assignmentNote: '',
    securityInquiryPayment: '',
    riderCode: '',
    contactsExceptionApproved: false,
    contactsExceptionBy: '',
    contactsExceptionReason: '',
    phoneSecondary: '',
    nationalId: '',
    detailedAddress: '',
    age: '',
    studentStatus: '',
    lectureAbsenceReason: '',
    activationNotActivatedReason: '',
    contactsExceptionAt: '',
    ...partial,
  } as Candidate;
}

describe('filterCandidates — q search normalization', () => {
  it('phone search matches WITH the leading zero (stored phone has none)', () => {
    const list = [makeCandidate({ fullName: 'أحمد محمد', phone: '1000000002' })];
    assert.equal(filterCandidates(list, { q: '01000000002' }).length, 1);
  });

  it('phone search matches WITHOUT the leading zero', () => {
    const list = [makeCandidate({ fullName: 'أحمد محمد', phone: '1000000002' })];
    assert.equal(filterCandidates(list, { q: '1000000002' }).length, 1);
  });

  it('phone search matches Arabic-Indic digits', () => {
    const list = [makeCandidate({ fullName: 'أحمد محمد', phone: '1000000002' })];
    assert.equal(filterCandidates(list, { q: '٠١٠٠٠٠٠٠٠٠٢' }).length, 1);
  });

  it('name search is Arabic-insensitive (alef/hamza variants)', () => {
    const list = [makeCandidate({ fullName: 'أحمد محمد', phone: '1000000002' })];
    assert.equal(filterCandidates(list, { q: 'احمد' }).length, 1);
    assert.equal(filterCandidates(list, { q: 'ابراهيم' }).length, 0);
  });

  it('jobAd search is Arabic-insensitive too', () => {
    const list = [makeCandidate({ fullName: 'كريم علي', phone: '1111111111', jobAd: 'إعلان فيسبوك' })];
    assert.equal(filterCandidates(list, { q: 'اعلان' }).length, 1);
  });

  it('a non-matching query still finds nothing', () => {
    const list = [makeCandidate({ fullName: 'أحمد محمد', phone: '1000000002' })];
    assert.equal(filterCandidates(list, { q: 'محمود' }).length, 0);
    assert.equal(filterCandidates(list, { q: '9999999999' }).length, 0);
  });
});

describe('filterCandidates — girl-intake row', () => {
  it('finds a girl-created applicant by name AND by phone with the leading zero', () => {
    const { row58 } = buildIntakeCandidate(
      {
        fullName: 'أحمد محمد',
        phone: '01000000002',
        governorate: 'الإسكندرية',
        adId: 'ad-1',
        adTitle: 'إعلان فيسبوك',
        vehiclePlan: 'موتوسيكل',
      },
      'WA-024', // ابتهال — advertising girl
      'c_girl_test_1'
    );
    const parsed = rowToCandidate(row58, 2);
    assert.notEqual(parsed, null, 'girl-intake row must parse into a candidate');
    assert.equal(parsed!.pipelineStatus, 'active', 'girl-intake row defaults to active pipeline');

    const list = [parsed!];
    assert.equal(filterCandidates(list, { q: 'احمد' }).length, 1, 'found by name (Arabic-insensitive)');
    assert.equal(filterCandidates(list, { q: '01000000002' }).length, 1, 'found by phone WITH leading zero');
    assert.equal(filterCandidates(list, { q: '1000000002' }).length, 1, 'found by phone without zero');
  });
});
