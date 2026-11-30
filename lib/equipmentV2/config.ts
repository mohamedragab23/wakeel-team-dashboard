/**
 * Equipment V2 — runtime configuration (Phase 3).
 *
 * Three environment values, each fail-closed:
 *
 * - EQUIPMENT_V2_SPREADSHEET_ID (REQUIRED for any V2 write/read of V2 tabs):
 *   the spreadsheet that holds the NEW V2 tabs (تسليمات_معدات_V2 etc.).
 *   There is intentionally NO default — it must never silently fall back
 *   to the production sheet (1HbSrZQ02CsdU0XqnHUNg168e_khH50ZUdmj-FMyalf0).
 *   Until Mohamed points it at a spreadsheet (a test copy first), every
 *   V2 write fails with a clear "not configured" error and nothing is
 *   written anywhere.
 * - EQUIPMENT_V2_MOHAMED_USER_ID (REQUIRED for approvals): Mohamed's admin
 *   login code — the userId the named-approver gate compares against.
 *   Until it is set, NO delivery approval and NO cycle close can pass
 *   (the gate fails closed by design).
 * - EQUIPMENT_DELIVERY_PHOTOS_FOLDER_ID (optional): Drive folder for
 *   delivery photos. Default is the EXISTING folder Mohamed confirmed
 *   2026-11-30 — "فولدر صور التسليمات والمعدات"
 *   (ID 17CxCIPGITKU7RnBB7ciFcYcmVOzUkzvL, owner operations@wakeel-eg.com).
 *   Never create a new folder from code; never store photos as base64 in
 *   Sheets. The service account the dashboard uses for Sheets must be
 *   shared on that folder as Editor, or uploads fail with 403.
 */

import { EquipmentV2Error } from './pricing';
import type { Actor, ApproverConfig } from './liability';

/** Confirmed by Mohamed 2026-11-30 — existing folder, do NOT create another. */
export const DELIVERY_PHOTOS_FOLDER_ID_DEFAULT = '17CxCIPGITKU7RnBB7ciFcYcmVOzUkzvL';
export const DELIVERY_PHOTOS_FOLDER_NAME = 'فولدر صور التسليمات والمعدات';

/** Drive folder for delivery photos (confirmed folder by default). */
export function getDeliveryPhotosFolderId(): string {
  return process.env.EQUIPMENT_DELIVERY_PHOTOS_FOLDER_ID?.trim() || DELIVERY_PHOTOS_FOLDER_ID_DEFAULT;
}

/** Spreadsheet holding the V2 tabs. Throws when unset — never defaults to production. */
export function getV2SpreadsheetId(): string {
  const id = process.env.EQUIPMENT_V2_SPREADSHEET_ID?.trim();
  if (!id) {
    throw new EquipmentV2Error(
      'EQUIPMENT_V2_SPREADSHEET_ID is not configured — V2 storage is disabled (fail-closed). ' +
        'Point it at a test spreadsheet first; never point it at the production sheet without Mohamed’s approval.',
    );
  }
  return id;
}

/** Named-approver config. Throws when unset — the gate then refuses everything. */
export function getApproverConfig(): ApproverConfig {
  const mohamedUserId = process.env.EQUIPMENT_V2_MOHAMED_USER_ID?.trim();
  if (!mohamedUserId) {
    throw new EquipmentV2Error(
      'EQUIPMENT_V2_MOHAMED_USER_ID is not configured — no delivery approval or cycle close can pass (fail-closed). ' +
        'Set it to Mohamed’s admin login code.',
    );
  }
  return { mohamedUserId };
}

/** Build a V2 Actor from a verified JWT payload ({ code, name, role }). */
export function actorFromDecoded(decoded: {
  code?: string;
  name?: string;
  role?: string;
} | null): Actor {
  if (!decoded || !decoded.code || !decoded.role) {
    throw new EquipmentV2Error('missing actor identity in token');
  }
  const role = decoded.role as Actor['role'];
  if (role !== 'admin' && role !== 'supervisor' && role !== 'recruitment_manager') {
    throw new EquipmentV2Error(`unknown actor role "${decoded.role}"`);
  }
  return { userId: decoded.code, name: decoded.name ?? decoded.code, role };
}
