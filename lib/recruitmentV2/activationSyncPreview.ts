import { normalizeImportHeader, NAME_HEADERS, PHONE_HEADERS, RIDER_ID_HEADERS, STATUS_HEADERS } from './importTab';
import { phoneKey, previewReconciliation, type ImportRecord } from './importReconciliation';

/** Parse the import once per run; never treat an unreadable or malformed tab as empty. */
export function parseActivationImport(values: unknown[][]): ImportRecord[] {
  if (values.length < 2) throw new Error('Import tab has no data');
  const header = values[0].map(normalizeImportHeader);
  const phone = header.findIndex(x => PHONE_HEADERS.has(x));
  const code = header.findIndex(x => RIDER_ID_HEADERS.has(x));
  const status = header.findIndex(x => STATUS_HEADERS.has(x));
  const name = header.findIndex(x => NAME_HEADERS.has(x));
  if ([phone, code, status, name].some(x => x < 0)) throw new Error('Import tab missing required columns');
  return values.slice(1).filter(row => row.some(Boolean)).map(row => ({
    phone: String(row[phone] ?? ''), riderCode: String(row[code] ?? ''), status: String(row[status] ?? ''),
  }));
}

export function planActivationPreview(candidateRows: string[][], newRows: ImportRecord[], reactivationRows: ImportRecord[]) {
  const candidates = candidateRows.filter(row => String(row[0] ?? '').trim());
  const preview = previewReconciliation(candidates.map(row => ({
    id: row[0], phone: row[2] ?? '', workedBefore: String(row[23] ?? '').trim() === 'نعم',
  })), newRows, reactivationRows);
  return preview.map((result, i) => {
    const row = candidates[i];
    const worked = String(row[23] ?? '').trim();
    if (worked !== 'نعم' && worked !== 'لا') return { ...result, decision: {kind:'review' as const, reason:'unknown_reactivation_type'} };
    if (!phoneKey(row[2] ?? '')) return { ...result, decision: {kind:'review' as const, reason:'invalid_phone'} };
    const currentCode = String(row[40] ?? '').trim();
    if (result.decision.kind === 'matched' && currentCode && currentCode !== result.decision.riderCode)
      return { ...result, decision: {kind:'review' as const, reason:'existing_code_conflict'} };
    return result;
  });
}
