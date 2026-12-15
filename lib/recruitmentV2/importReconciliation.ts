/** Read-only matching for imported Talabat rows; ambiguous identities never update a candidate. */
export type ImportRecord = { phone: string; riderCode: string; status: string };
export type ImportDecision =
  | { kind: 'matched'; riderCode: string }
  | { kind: 'review'; reason: string }
  | { kind: 'not_found' };

export function phoneKey(value: string): string {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('20') && digits.length === 12) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = digits.slice(1);
  return /^1\d{9}$/.test(digits) ? digits : '';
}

export type CandidateForReconciliation = { id: string; phone: string; workedBefore: boolean };
export type ReconciliationPreview = { candidateId: string; source: 'new' | 'reactivation'; decision: ImportDecision };

/** Produces a preview only. It does not mutate recruitment, send notifications or approve delivery. */
export function previewReconciliation(candidates: CandidateForReconciliation[], newRows: ImportRecord[], reactivationRows: ImportRecord[]): ReconciliationPreview[] {
  const counts = new Map<string, number>();
  for (const candidate of candidates) {
    const key = phoneKey(candidate.phone);
    if (key) counts.set(key, (counts.get(key) || 0) + 1);
  }
  return candidates.map(candidate => {
    const source = candidate.workedBefore ? 'reactivation' : 'new';
    const key = phoneKey(candidate.phone);
    let decision: ImportDecision;
    if (key && (counts.get(key) || 0) > 1) decision = { kind: 'review', reason: 'duplicate_candidate_phone' };
    else {
      const expected = candidate.workedBefore ? reactivationRows : newRows;
      const other = candidate.workedBefore ? newRows : reactivationRows;
      const hasOther = !!key && other.some(row => phoneKey(row.phone) === key);
      const hasExpected = !!key && expected.some(row => phoneKey(row.phone) === key);
      if (hasOther && !hasExpected) decision = { kind: 'review', reason: 'wrong_source_tab' };
      else if (hasOther && hasExpected) decision = { kind: 'review', reason: 'both_source_tabs' };
      else decision = reconcileImportPhone(candidate.phone, expected, candidate.workedBefore ? 'Approved & Created' : 'Approved');
    }
    return { candidateId: candidate.id, source, decision };
  });
}

export function reconcileImportPhone(phone: string, records: ImportRecord[], approvedStatus: string): ImportDecision {
  const key = phoneKey(phone);
  if (!key) return { kind: 'review', reason: 'invalid_phone' };
  const matches = records.filter(row => phoneKey(row.phone) === key);
  if (!matches.length) return { kind: 'not_found' };
  const statuses = new Set(matches.map(row => row.status.trim().toLowerCase()));
  if (statuses.size !== 1 || !statuses.has(approvedStatus.trim().toLowerCase()))
    return { kind: 'review', reason: 'status_conflict_or_not_approved' };
  const codes = new Set(matches.map(row => row.riderCode.trim()));
  if (codes.size !== 1) return { kind: 'review', reason: 'code_conflict' };
  const riderCode = [...codes][0];
  if (!/^\d{6,}$/.test(riderCode)) return { kind: 'review', reason: 'invalid_code' };
  return { kind: 'matched', riderCode };
}
