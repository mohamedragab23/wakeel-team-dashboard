/**
 * Recruitment V2 — shared error type (Phase 2).
 *
 * Routes translate this into a 400/503 with the Arabic message; the message
 * is written for the user (manager / admin), never a raw stack trace.
 */
export class RecruitmentV2Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RecruitmentV2Error';
  }
}
