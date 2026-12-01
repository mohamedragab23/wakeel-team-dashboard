/**
 * SRS-014 Phase B — Recruitment V2 acceptance (pure + permission helpers).
 * No Google Sheets writes. Toggle FEATURE_RECRUITMENT_V2_ENABLED in-process only.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ACTIVATION_CONTACTS_BLOCKED_AR,
  deriveRecruitmentPipelineStage,
  isNewFinalAssignment,
  normalizeIdentityPhone,
  normalizeNationalId,
  phonesMatchForDuplicate,
  normalizeSecurityFeeInput,
  validateActivationPatch,
  validateContactInput,
  validateEquipmentHandoverPatch,
  validateLectureAttendancePatch,
  validateRiderCodeForActivation,
  PIPELINE_STAGE_LABELS_AR,
} from './phaseB';
import {
  assertContactsExceptionPermission,
  assertOpsAssignmentPermission,
} from './recruitmentV2';
import { defaultCandidateFields, type Candidate } from './types';
import { isRecruitmentV2Enabled } from '@/lib/srs014Flags';
import {
  CANDIDATE_HEADERS,
  CANDIDATE_CONTACT_HEADERS,
  LECTURE_ATTENDANCE_VALUES,
  RECRUITMENT_PIPELINE_STAGE_VALUES,
} from './types';

function baseCandidate(partial: Partial<Candidate> = {}): Candidate {
  const fields = defaultCandidateFields(
    {
      fullName: 'SRS014QA_PhaseB',
      phone: '01000000000',
      jobAd: 'test',
      ...partial,
    },
    'qa'
  );
  return { id: 'cand_test', ...fields, ...partial };
}

describe('SRS-014 Phase B — security fee normalize', () => {
  it('accepts PAID / NOT_PAID / UNPAID alias', () => {
    assert.equal(normalizeSecurityFeeInput('PAID'), 'PAID');
    assert.equal(normalizeSecurityFeeInput('paid'), 'PAID');
    assert.equal(normalizeSecurityFeeInput('NOT_PAID'), 'NOT_PAID');
    assert.equal(normalizeSecurityFeeInput('UNPAID'), 'NOT_PAID');
    assert.equal(normalizeSecurityFeeInput('unpaid'), 'NOT_PAID');
    assert.equal(normalizeSecurityFeeInput('maybe'), null);
  });
});

describe('SRS-014 Phase B — family contacts validation', () => {
  it('requires name and phone', () => {
    assert.ok(validateContactInput({ name: '', relationship: 'أب', phone: '01' }));
    assert.equal(
      validateContactInput({ name: 'أحمد', relationship: 'أب', phone: '01011111111' }),
      null
    );
  });

  it('requires custom relationship when أخرى', () => {
    assert.match(
      String(validateContactInput({ name: 'س', relationship: 'أخرى', phone: '010', relationshipOther: '' })),
      /أخرى/
    );
    assert.equal(
      validateContactInput({
        name: 'س',
        relationship: 'أخرى',
        phone: '010',
        relationshipOther: 'صديق',
      }),
      null
    );
  });

  it('rejects invalid relationship', () => {
    assert.ok(validateContactInput({ name: 'س', relationship: 'جار', phone: '010' }));
  });
});

describe('SRS-014 Phase B — lecture / attendance', () => {
  it('requires lecture date when YES (حضر)', () => {
    const existing = baseCandidate({ lectureAttendance: '' });
    assert.match(
      String(validateLectureAttendancePatch(existing, { lectureAttendance: 'حضر' })),
      /تاريخ حضور/
    );
    assert.equal(
      validateLectureAttendancePatch(existing, {
        lectureAttendance: 'حضر',
        lectureDate: '2026-08-01',
      }),
      null
    );
  });

  it('requires absence reason when NO (لم يحضر)', () => {
    const existing = baseCandidate({
      lectureAttendance: '',
      lectureAbsenceReason: '',
    });
    const err = validateLectureAttendancePatch(existing, {
      lectureAttendance: 'لم يحضر',
    });
    assert.match(String(err), /سبب عدم الحضور/);
  });

  it('allows absence with reason', () => {
    const existing = baseCandidate({ lecturePlannedDate: '2026-08-01' });
    assert.equal(
      validateLectureAttendancePatch(existing, {
        lectureAttendance: 'لم يحضر',
        lectureAbsenceReason: 'مرض',
      }),
      null
    );
  });

  it("P2-11 — 'لن يحضر أبداً' needs a reason too, and passes with one", () => {
    const existing = baseCandidate({
      lectureAttendance: '',
      lectureAbsenceReason: '',
    });
    assert.match(
      String(
        validateLectureAttendancePatch(existing, {
          lectureAttendance: 'لن يحضر أبداً',
        })
      ),
      /سبب عدم الحضور/
    );
    assert.equal(
      validateLectureAttendancePatch(existing, {
        lectureAttendance: 'لن يحضر أبداً',
        lectureAbsenceReason: 'سافر نهائياً',
      }),
      null
    );
  });
});

describe('SRS-014 Phase B — equipment handover', () => {
  it('requires date when received YES', () => {
    const existing = baseCandidate({ equipmentStatus: '' });
    assert.match(
      String(
        validateEquipmentHandoverPatch(existing, { equipmentStatus: 'تم الاستلام' })
      ),
      /تاريخ استلام/
    );
    assert.equal(
      validateEquipmentHandoverPatch(existing, {
        equipmentStatus: 'تم الاستلام',
        equipmentDate: '2026-08-02',
      }),
      null
    );
  });

  it('requires reason when received NO', () => {
    const existing = baseCandidate({ equipmentStatus: '' });
    assert.match(
      String(validateEquipmentHandoverPatch(existing, { equipmentStatus: 'لم يستلم' })),
      /سبب عدم الاستلام/
    );
    assert.equal(
      validateEquipmentHandoverPatch(existing, {
        equipmentStatus: 'لم يستلم',
        equipmentNotReceivedReason: 'غير متوفر',
      }),
      null
    );
  });
});

describe('SRS-014 Phase B — activation + rider code', () => {
  it('rejects invalid / empty rider code on activation', () => {
    assert.ok(validateRiderCodeForActivation(''));
    assert.ok(validateRiderCodeForActivation('WA-001'));
    assert.equal(validateRiderCodeForActivation('12345'), null);
  });
  it('requires rider code + activation date when becoming activated', () => {
    const existing = baseCandidate({
      activationStatus: 'غير مفعل',
      lectureAttendance: 'حضر',
      lectureDate: '2026-08-02',
      lectureConfirmed: 'مؤكد',
    });
    assert.match(
      String(validateActivationPatch(existing, { activationStatus: 'مفعل - تم القبول' })),
      /كود المندوب/
    );
    assert.match(
      String(
        validateActivationPatch(existing, {
          activationStatus: 'مفعل - تم القبول',
          riderCode: '98765',
        })
      ),
      /تاريخ التفعيل/
    );
    assert.equal(
      validateActivationPatch(existing, {
        activationStatus: 'مفعل - تم القبول',
        riderCode: '98765',
        activationDate: '2026-08-03',
      }),
      null
    );
  });

  it('requires rider code + date when activationConfirmed becomes مؤكد', () => {
    const existing = baseCandidate({
      activationStatus: 'غير مفعل',
      activationConfirmed: 'غير مؤكد',
      lectureAttendance: 'حضر',
      lectureDate: '2026-08-02',
      riderCode: '',
    });
    assert.match(
      String(validateActivationPatch(existing, { activationConfirmed: 'مؤكد' })),
      /كود المندوب/
    );
    assert.equal(
      validateActivationPatch(existing, {
        activationConfirmed: 'مؤكد',
        riderCode: '4821034',
        activationDate: '2026-08-03',
      }),
      null
    );
  });

  it('requires reason when not activated / rejected', () => {
    const existing = baseCandidate({ activationStatus: 'غير مفعل' });
    assert.match(
      String(validateActivationPatch(existing, { activationStatus: 'مرفوض' })),
      /سبب عدم التفعيل/
    );
    assert.equal(
      validateActivationPatch(existing, {
        activationStatus: 'مرفوض',
        activationNotActivatedReason: 'لم يكتمل المستندات',
      }),
      null
    );
  });
});

describe('P0-2 — legacy activation enforces the V2 rules (lecture+1, Friday, attendance)', () => {
  // Lecture 2026-08-02 is a Sunday; activation 2026-08-03 (Monday) is lecture+1.
  const attended = (partial: Partial<Candidate> = {}) =>
    baseCandidate({
      activationStatus: 'غير مفعل',
      activationConfirmed: 'غير مؤكد',
      lectureAttendance: 'حضر',
      lectureDate: '2026-08-02',
      lectureConfirmed: 'مؤكد',
      riderCode: '98765',
      ...partial,
    });

  it('rejects activation when the lecture was not attended', () => {
    const existing = attended({ lectureAttendance: 'لم يحضر' });
    assert.match(
      String(
        validateActivationPatch(existing, {
          activationStatus: 'مفعل - تم القبول',
          activationDate: '2026-08-03',
        })
      ),
      /حضور المحاضرة/
    );
  });

  it('rejects activation when lectureConfirmed is مؤكد but attendance is not حضر', () => {
    const existing = attended({ lectureAttendance: 'غائب', lectureConfirmed: 'مؤكد' });
    assert.match(
      String(
        validateActivationPatch(existing, {
          activationStatus: 'مفعل - تم القبول',
          activationDate: '2026-08-03',
        })
      ),
      /حضور المحاضرة/
    );
  });

  it('rejects activation when the lecture date is missing', () => {
    const existing = attended({ lectureDate: '' });
    assert.match(
      String(
        validateActivationPatch(existing, {
          activationStatus: 'مفعل - تم القبول',
          activationDate: '2026-08-03',
        })
      ),
      /حضور المحاضرة/
    );
  });

  it('rejects a Friday lecture (2026-12-04 is a Friday)', () => {
    const existing = attended({ lectureDate: '2026-12-04' });
    assert.match(
      String(
        validateActivationPatch(existing, {
          activationStatus: 'مفعل - تم القبول',
          activationDate: '2026-12-05',
        })
      ),
      /الجمعة/
    );
  });

  it('rejects an activation date that is not lecture + 1 day', () => {
    const existing = attended();
    assert.match(
      String(
        validateActivationPatch(existing, {
          activationStatus: 'مفعل - تم القبول',
          activationDate: '2026-08-04',
        })
      ),
      /اليوم التالي للمحاضرة/
    );
    assert.match(
      String(
        validateActivationPatch(existing, {
          activationStatus: 'مفعل - تم القبول',
          activationDate: '2026-08-02',
        })
      ),
      /اليوم التالي للمحاضرة/
    );
  });

  it('accepts lecture + 1 (Sunday lecture → Monday activation)', () => {
    assert.equal(
      validateActivationPatch(attended(), {
        activationStatus: 'مفعل - تم القبول',
        activationDate: '2026-08-03',
      }),
      null
    );
  });

  it('accepts a Thursday lecture activating on Friday (Friday rule is on the lecture date, as in V2)', () => {
    // 2026-12-03 Thursday → 2026-12-04 Friday: V2 allows it, so must the PUT.
    const existing = attended({ lectureDate: '2026-12-03' });
    assert.equal(
      validateActivationPatch(existing, {
        activationStatus: 'مفعل - تم القبول',
        activationDate: '2026-12-04',
      }),
      null
    );
  });

  it('enforces lecture+1 on the confirm-only path too', () => {
    assert.match(
      String(
        validateActivationPatch(attended(), {
          activationConfirmed: 'مؤكد',
          activationDate: '2026-08-05',
        })
      ),
      /اليوم التالي للمحاضرة/
    );
    assert.equal(
      validateActivationPatch(attended(), {
        activationConfirmed: 'مؤكد',
        activationDate: '2026-08-03',
      }),
      null
    );
  });

  it('does not block non-activation patches or edits of already-activated riders', () => {
    const notActivated = attended();
    assert.equal(validateActivationPatch(notActivated, { notes: 'ملاحظة' }), null);
    const already = attended({
      activationStatus: 'مفعل - تم القبول',
      activationConfirmed: 'مؤكد',
      activationDate: '2026-08-03',
    });
    assert.equal(validateActivationPatch(already, { equipmentStatus: 'تم الاستلام' }), null);
    // Re-sending the same activated status is not "becoming" activated.
    assert.equal(
      validateActivationPatch(already, { activationStatus: 'مفعل - تم القبول' }),
      null
    );
  });
});

describe('P0-3 — new final assignment detection (legacy PUT → المناديب upsert)', () => {
  it('detects a new assignment, a re-assignment, and a no-op re-save', () => {
    const existing = baseCandidate({ finalAssignedSupervisorCode: '' });
    assert.equal(
      isNewFinalAssignment(existing, { finalAssignedSupervisorCode: 'WA-010' }),
      true
    );
    assert.equal(isNewFinalAssignment(existing, { notes: 'x' }), false);
    assert.equal(isNewFinalAssignment(existing, {}), false);
    const assigned = baseCandidate({ finalAssignedSupervisorCode: 'WA-010' });
    assert.equal(
      isNewFinalAssignment(assigned, { finalAssignedSupervisorCode: 'WA-010' }),
      false
    );
    assert.equal(
      isNewFinalAssignment(assigned, { finalAssignedSupervisorCode: 'WA-011' }),
      true
    );
    assert.equal(
      isNewFinalAssignment(assigned, { finalAssignedSupervisorCode: '' }),
      false
    );
  });
});

describe('SRS-014 Phase B — pipeline stages', () => {
  it('labels cover all stages', () => {
    for (const stage of Object.keys(PIPELINE_STAGE_LABELS_AR)) {
      assert.ok(PIPELINE_STAGE_LABELS_AR[stage as keyof typeof PIPELINE_STAGE_LABELS_AR]);
    }
  });

  it("every pipeline stage value has a label, and the won't-attend attendance value exists", () => {
    for (const stage of RECRUITMENT_PIPELINE_STAGE_VALUES) {
      assert.ok(
        PIPELINE_STAGE_LABELS_AR[stage],
        `missing label for stage ${stage}`
      );
    }
    assert.ok(
      (LECTURE_ATTENDANCE_VALUES as readonly string[]).includes('لن يحضر أبداً')
    );
  });

  it('derives awaiting_lecture / attended / activated_awaiting_ops', () => {
    const future = '2099-01-01';
    assert.equal(
      deriveRecruitmentPipelineStage(
        baseCandidate({
          hiringDecision: 'هيشتغل',
          lecturePlannedDate: future,
          lectureAttendance: 'لم يحضر',
          lectureConfirmed: 'غير مؤكد',
        })
      ),
      'awaiting_lecture'
    );
    assert.equal(
      deriveRecruitmentPipelineStage(
        baseCandidate({
          lectureAttendance: 'حضر',
          lectureConfirmed: 'مؤكد',
          activationStatus: 'غير مفعل',
        })
      ),
      'attended_awaiting_activation'
    );
    assert.equal(
      deriveRecruitmentPipelineStage(
        baseCandidate({
          activationStatus: 'مفعل - تم القبول',
          activationConfirmed: 'مؤكد',
          finalAssignedSupervisorCode: '',
        })
      ),
      'activated_awaiting_ops_assignment'
    );
    assert.equal(
      deriveRecruitmentPipelineStage(
        baseCandidate({
          activationStatus: 'مفعل - تم القبول',
          finalAssignedSupervisorCode: 'WA-010',
        })
      ),
      'activated'
    );
  });

  it('derives rescheduled after absence + new planned date', () => {
    assert.equal(
      deriveRecruitmentPipelineStage(
        baseCandidate({
          lectureAttendance: 'لم يحضر',
          lectureAbsenceReason: 'سفر',
          lectureDate: '2026-08-01',
          lecturePlannedDate: '2026-08-10',
          lectureConfirmed: 'غير مؤكد',
        })
      ),
      'rescheduled'
    );
  });

  it("P2-11 — derives will_not_attend for 'لن يحضر أبداً', never awaiting_lecture", () => {
    assert.equal(
      deriveRecruitmentPipelineStage(
        baseCandidate({
          hiringDecision: 'هيشتغل',
          lecturePlannedDate: '2026-08-01',
          lectureDate: '2026-08-01',
          lectureAttendance: 'لن يحضر أبداً',
          lectureAbsenceReason: 'سافر نهائياً',
          lectureConfirmed: 'غير مؤكد',
        })
      ),
      'will_not_attend'
    );
    assert.equal(PIPELINE_STAGE_LABELS_AR.will_not_attend, 'لن يحضر المحاضرة أبداً');
  });
});

function withRecruitmentV2Flag<T>(enabled: boolean, fn: () => T): T {
  const prev = process.env.FEATURE_RECRUITMENT_V2_ENABLED;
  try {
    if (enabled) process.env.FEATURE_RECRUITMENT_V2_ENABLED = 'true';
    else delete process.env.FEATURE_RECRUITMENT_V2_ENABLED;
    return fn();
  } finally {
    if (prev === undefined) delete process.env.FEATURE_RECRUITMENT_V2_ENABLED;
    else process.env.FEATURE_RECRUITMENT_V2_ENABLED = prev;
  }
}

describe('SRS-014 Phase B — permissions (flag ON)', () => {
  it('Recruitment Manager cannot assign Ops supervisor', () => {
    withRecruitmentV2Flag(true, () => {
      assert.equal(isRecruitmentV2Enabled(), true);
      const existing = baseCandidate({ finalAssignedSupervisorCode: '' });
      const err = assertOpsAssignmentPermission(
        'recruitment_manager',
        { finalAssignedSupervisorCode: 'WA-010' },
        existing
      );
      assert.match(String(err), /أدمن/);
      const prefErr = assertOpsAssignmentPermission(
        'recruitment_manager',
        { assignedSupervisorCode: 'WA-010' },
        existing
      );
      assert.match(String(prefErr), /أدمن/);
    });
  });

  it('Admin can assign Ops supervisor', () => {
    withRecruitmentV2Flag(true, () => {
      const existing = baseCandidate({ finalAssignedSupervisorCode: '' });
      assert.equal(
        assertOpsAssignmentPermission('admin', { finalAssignedSupervisorCode: 'WA-010' }, existing),
        null
      );
    });
  });

  it('Recruitment Manager cannot approve contacts exception', () => {
    withRecruitmentV2Flag(true, () => {
      const existing = baseCandidate({ contactsExceptionApproved: false });
      const err = assertContactsExceptionPermission(
        'recruitment_manager',
        { contactsExceptionApproved: true },
        existing
      );
      assert.match(String(err), /أدمن/);
    });
  });

  it('Admin can approve contacts exception', () => {
    withRecruitmentV2Flag(true, () => {
      const existing = baseCandidate({ contactsExceptionApproved: false });
      assert.equal(
        assertContactsExceptionPermission(
          'admin',
          { contactsExceptionApproved: true, contactsExceptionReason: 'ظروف خاصة' },
          existing
        ),
        null
      );
    });
  });
});

describe('SRS-014 Phase B — flag OFF regression', () => {
  it('flag defaults OFF and permission helpers are no-ops', () => {
    withRecruitmentV2Flag(false, () => {
      assert.equal(isRecruitmentV2Enabled(), false);
      const existing = baseCandidate();
      assert.equal(
        assertOpsAssignmentPermission(
          'recruitment_manager',
          { finalAssignedSupervisorCode: 'WA-010' },
          existing
        ),
        null
      );
      assert.equal(
        assertContactsExceptionPermission(
          'recruitment_manager',
          { contactsExceptionApproved: true },
          existing
        ),
        null
      );
    });
  });
});

describe('SRS-014 Phase B — identity normalization + activation copy', () => {
  it('normalizes phone/NID digits and exposes activation contacts message', () => {
    assert.equal(normalizeIdentityPhone('010-1234 5678'), '01012345678');
    assert.equal(normalizeNationalId('298-01-011234567'), '29801011234567');
    assert.equal(phonesMatchForDuplicate('01999111001', '1999111001'), true);
    assert.equal(phonesMatchForDuplicate('01999111001', '01999111002'), false);
    assert.match(ACTIVATION_CONTACTS_BLOCKED_AR, /جهتي اتصال/);
    assert.match(ACTIVATION_CONTACTS_BLOCKED_AR, /موافقة الإدارة/);
  });
});

describe('SRS-014 Phase B — sheet header compatibility (additive)', () => {
  it('candidate headers append Phase B columns at the end', () => {
    const idx = CANDIDATE_HEADERS.indexOf('contactsExceptionReason');
    assert.ok(idx >= 0);
    assert.equal(CANDIDATE_HEADERS[idx + 1], 'phoneSecondary');
    assert.ok(CANDIDATE_HEADERS.includes('nationalId'));
    assert.ok(CANDIDATE_HEADERS.includes('lectureAbsenceReason'));
    assert.ok(CANDIDATE_HEADERS.includes('activationNotActivatedReason'));
    assert.ok(CANDIDATE_HEADERS.includes('contactsExceptionAt'));
    // Must not rename securityInquiryPayment storage key
    assert.ok(CANDIDATE_HEADERS.includes('securityInquiryPayment'));
  });

  it('contacts sheet has expected headers', () => {
    assert.deepEqual(
      [...CANDIDATE_CONTACT_HEADERS],
      [
        'contactId',
        'candidateId',
        'name',
        'relationship',
        'relationshipOther',
        'phone',
        'active',
        'createdAt',
        'createdBy',
      ]
    );
  });
});
