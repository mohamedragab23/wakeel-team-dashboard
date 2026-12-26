import { createHash } from 'node:crypto';

const TRANSIENT_CODES = new Set([
  'CONNECT_TIMEOUT', 'CONNECTION_CLOSED', 'CONNECTION_ENDED', 'CONNECTION_DESTROYED',
  'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ENETUNREACH', 'EHOSTUNREACH',
  '57P01', '57P02', '57P03', '08000', '08001', '08003', '08006', '08007', '08P01',
]);

export class TicketRequestConflict extends Error {
  constructor() { super('ticket_request_conflict'); this.name = 'TicketRequestConflict'; }
}

export function isTransientConnectionError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (let i = 0; i < 4 && current && !seen.has(current); i++) {
    seen.add(current);
    if (typeof current !== 'object') break;
    const item = current as { code?: unknown; cause?: unknown };
    if (typeof item.code === 'string' && TRANSIENT_CODES.has(item.code.toUpperCase())) return true;
    current = item.cause;
  }
  return false;
}

export async function retryTransientConnection<T>(action: () => Promise<T>, pause = (ms:number) => new Promise<void>(resolve => setTimeout(resolve, ms))): Promise<T> {
  try { return await action(); }
  catch (error) {
    if (!isTransientConnectionError(error)) throw error;
    await pause(750);
    return action();
  }
}

export function ticketRequestFingerprint(input: unknown, actorCode: string, files: Array<{name:string;type:string;size:number;buffer:Buffer}>): string {
  const fileSignatures = files.map(file => ({
    name: file.name, type: file.type, size: file.size,
    hash: createHash('sha256').update(file.buffer).digest('hex'),
  }));
  return createHash('sha256').update(JSON.stringify({input, actorCode, files:fileSignatures})).digest('hex');
}

export function isTicketRequestId(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
