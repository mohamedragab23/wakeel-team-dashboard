/**
 * Recruitment V2 — family (emergency) contacts view for the normal rider
 * search (pure, Phase 4).
 *
 * Plan §4.5: the rider-360 page already shows family contacts; the NORMAL
 * rider search (قائمة المناديب) does not — that is the gap this closes.
 *
 * Data sources (read-only display — nothing here edits family data):
 * - The actual contacts (name / relationship / phone) live in the legacy
 *   `جهات_اتصال_المرشحين` tab, linked by candidateId ← riderCode
 *   (`listByCandidate` returns ACTIVE contacts only, max 3).
 * - The insurance declaration in the V2 documents tab
 *   (`مستندات_المرشحين_V2`, docType `insurance_declaration`) carries the
 *   family-contacts count recorded at upload time — a cross-check, not the
 *   contact list itself.
 *
 * States:
 * - `recorded` — at least one active contact found; the list is shown with
 *   the source label "ورقة إقرار التأمين ضد الحوادث".
 * - `not_recorded` — NO contact found. This is shown EXPLICITLY ("غير
 *   مسجلة") — never an empty list passed off as data, and never a guess.
 *   The note says why: no candidate file linked to this rider code, or a
 *   candidate file exists but no contacts were recorded in it.
 * - `mismatch` — the insurance declaration says N family contacts were
 *   recorded, but the contacts tab is empty. That is a data inconsistency
 *   to fix from the candidate's documents screen — NOT from the search
 *   screen (this view never writes).
 */

import type { CandidateContact } from '@/lib/recruitment/types';
import type { CandidateDoc } from './documents';

export type FamilyContactView = {
  name: string;
  relationship: string;
  relationshipOther: string;
  phone: string;
};

export type FamilyContactsResult = {
  riderCode: string;
  status: 'recorded' | 'not_recorded';
  contacts: FamilyContactView[];
  candidateFound: boolean;
  /** Source label shown with the list (insurance declaration). */
  sourceLabel: string;
  insuranceDeclaration: {
    present: boolean;
    familyContactsCount: number | null;
    uploadedAt: string | null;
  };
  /** Insurance doc claims contacts exist but the contacts tab is empty. */
  mismatch: boolean;
  noteAr: string;
};

export const FAMILY_CONTACTS_SOURCE_LABEL =
  'ورقة إقرار التأمين ضد الحوادث (جهات اتصال الطوارئ)';

/**
 * Build the read-only view. `contacts` must already be the ACTIVE contacts
 * for the candidate (listByCandidate). `insuranceDocs` are the candidate's
 * insurance_declaration docs from the V2 documents tab.
 */
export function buildFamilyContactsView(input: {
  riderCode: string;
  candidateId: string | null;
  contacts: readonly CandidateContact[];
  insuranceDocs: readonly CandidateDoc[];
}): FamilyContactsResult {
  const riderCode = String(input.riderCode ?? '').trim();
  const contacts: FamilyContactView[] = (input.contacts ?? []).map((c) => ({
    name: String(c.name ?? '').trim(),
    relationship: String(c.relationship ?? '').trim(),
    relationshipOther: String(c.relationshipOther ?? '').trim(),
    phone: String(c.phone ?? '').trim(),
  }));

  const insuranceDocs = [...(input.insuranceDocs ?? [])].sort((a, b) =>
    String(a.uploadedAt ?? '').localeCompare(String(b.uploadedAt ?? ''))
  );
  const latestInsurance = insuranceDocs.length > 0 ? insuranceDocs[insuranceDocs.length - 1] : null;
  const insuranceDeclaration = {
    present: latestInsurance !== null,
    familyContactsCount:
      latestInsurance?.familyContactsCount ?? null,
    uploadedAt: latestInsurance?.uploadedAt ?? null,
  };

  const recorded = contacts.length > 0;
  const mismatch =
    insuranceDeclaration.present &&
    (insuranceDeclaration.familyContactsCount ?? 0) > 0 &&
    contacts.length === 0;

  let noteAr: string;
  if (recorded) {
    noteAr = `جهات اتصال الأهل مسجلة من ${FAMILY_CONTACTS_SOURCE_LABEL} — ${contacts.length} ${
      contacts.length === 1 ? 'جهة اتصال' : contacts.length === 2 ? 'جهتا اتصال' : 'جهات اتصال'
    }. العرض للقراءة فقط — التعديل من ملف المرشح (شاشة المستندات).`;
  } else if (!input.candidateId) {
    noteAr =
      'جهات اتصال الأهل غير مسجلة — لا يوجد ملف مرشح مرتبط بكود الطيار ده (الطيار قديم أو اتسجل قبل نظام التعيينات).';
  } else if (mismatch) {
    noteAr = `إقرار التأمين مرفوع ومسجل فيه ${insuranceDeclaration.familyContactsCount} جهات اتصال، بس بياناتهم مش موجودة في تاب جهات الاتصال — عدم تطابق في البيانات، يتصلح من شاشة مستندات المرشح مش من هنا.`;
  } else {
    noteAr =
      'جهات اتصال الأهل غير مسجلة لهذا الطيار — مفيش أي جهة اتصال نشطة في ملفه.';
  }

  return {
    riderCode,
    status: recorded ? 'recorded' : 'not_recorded',
    contacts,
    candidateFound: Boolean(input.candidateId),
    sourceLabel: FAMILY_CONTACTS_SOURCE_LABEL,
    insuranceDeclaration,
    mismatch,
    noteAr,
  };
}
