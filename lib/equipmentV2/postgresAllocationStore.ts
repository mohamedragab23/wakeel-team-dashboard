import { createHash } from 'node:crypto';
import type { AtomicAllocationStore, AllocationRecord } from './allocationPersistence';
import type { getTicketingSql } from '@/lib/ticketing/db/client';

function payloadRecord(value: unknown): AllocationRecord {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    if (!parsed || typeof parsed !== 'object' || !(parsed as AllocationRecord).approval) throw new Error('invalid');
    return parsed as AllocationRecord;
  } catch { throw new Error('بيانات الاعتماد غير صالحة؛ يلزم المراجعة'); }
}

/** Stable economic identity: a retry's timestamp is not a new allocation. */
export function allocationFingerprint(record: AllocationRecord): string {
  const a = record.approval;
  return createHash('sha256').update(JSON.stringify([
    a.evidenceId,a.liabilityId,a.riderCode,a.cycleId,a.actualPiasters,a.actualDate,
    a.reportReference,a.approvedBy,record.submittedSha256,record.actualSha256,
    record.requestedEgp,record.actualTotalEgp,record.baseOutstandingPiasters,record.distribution.map((item)=>[item.label,item.requestedEgp,item.paidEgp]),
  ])).digest('hex');
}

/** Uses a database unique constraint, rather than a process-local check, to serialize retries. */
type Db = ReturnType<typeof getTicketingSql>;
type InsertResult = 'inserted' | 'exists_same' | 'exists_conflict';
export function postgresAllocationStore(sql: Db, transaction?: (fn: (tx: Db) => Promise<InsertResult>) => Promise<InsertResult>): AtomicAllocationStore {
  return {
    async insertOnce(record) {
      const a = record.approval;
      const fingerprint = allocationFingerprint(record);
      if (!Number.isSafeInteger(record.baseOutstandingPiasters) || record.baseOutstandingPiasters < 0 || !Number.isSafeInteger(a.actualPiasters) || a.actualPiasters < 0) throw new Error('Invalid liability balance');
      const run = transaction ?? ((fn: (tx: Db) => Promise<InsertResult>) => sql.begin((tx) => fn(tx as unknown as Db)));
      return run(async (tx) => {
        // Serializes approvals of different cycles for the same liability as well.
        await tx`SELECT pg_advisory_xact_lock(hashtextextended(${a.liabilityId}, 0))`;
        const existing = await tx`SELECT fingerprint FROM equipment_v2_allocation_evidence WHERE liability_id=${a.liabilityId} AND cycle_id=${a.cycleId}`;
        if (existing.length) return existing[0].fingerprint === fingerprint ? 'exists_same' : 'exists_conflict';
        const previous = await tx`SELECT payload FROM equipment_v2_allocation_evidence WHERE liability_id=${a.liabilityId}`;
        let alreadyApproved = 0;
        for (const row of previous) {
          const old = payloadRecord(row.payload);
          if (old.baseOutstandingPiasters !== record.baseOutstandingPiasters || old.approval.riderCode !== a.riderCode || !Number.isSafeInteger(old.approval.actualPiasters) || old.approval.actualPiasters < 0) throw new Error('العهدة تغيرت أو سجلاتها متعارضة؛ يلزم المراجعة');
          alreadyApproved += old.approval.actualPiasters;
        }
        if (!Number.isSafeInteger(alreadyApproved) || alreadyApproved + a.actualPiasters > record.baseOutstandingPiasters) throw new Error('مجموع السداد يتجاوز المتبقي على العهدة');
        const inserted = await tx`
          INSERT INTO equipment_v2_allocation_evidence (evidence_id,liability_id,cycle_id,rider_code,fingerprint,payload)
          VALUES (${a.evidenceId},${a.liabilityId},${a.cycleId},${a.riderCode},${fingerprint},${JSON.stringify(record)}::jsonb)
          ON CONFLICT (liability_id,cycle_id) DO NOTHING RETURNING fingerprint`;
        if (inserted.length !== 1) throw new Error('تعذر التحقق من سجل الاعتماد');
        return 'inserted';
      });
    },
  };
}

/** Fail closed if a stored row no longer matches the approval snapshot. */
function validateAllocationRows(rows: readonly Record<string, any>[]): AllocationRecord[] {
  return rows.map((row) => {
    const record = payloadRecord(row.payload);
    if (!record?.approval || record.approval.evidenceId !== row.evidence_id || record.approval.liabilityId !== row.liability_id || record.approval.cycleId !== row.cycle_id || record.approval.riderCode !== row.rider_code || allocationFingerprint(record) !== row.fingerprint) throw new Error('بيانات الاعتماد متعارضة؛ يلزم المراجعة');
    return record;
  });
}

export async function listLiabilityAllocations(sql: ReturnType<typeof getTicketingSql>, liabilityId: string): Promise<AllocationRecord[]> {
  if (!liabilityId.trim()) throw new Error('العهدة مطلوبة');
  const rows = await sql`SELECT evidence_id,liability_id,cycle_id,rider_code,fingerprint,payload FROM equipment_v2_allocation_evidence WHERE liability_id=${liabilityId} ORDER BY created_at,evidence_id`;
  return validateAllocationRows(rows);
}

export async function listAllAllocations(sql: ReturnType<typeof getTicketingSql>): Promise<AllocationRecord[]> {
  const rows = await sql`SELECT evidence_id,liability_id,cycle_id,rider_code,fingerprint,payload FROM equipment_v2_allocation_evidence ORDER BY created_at,evidence_id`;
  return validateAllocationRows(rows);
}
