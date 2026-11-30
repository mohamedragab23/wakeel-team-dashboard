import { getSheetData } from './googleSheets';
import { parseAdminsSheetDataMatrix, ADMIN_SHEET_TAB_CANDIDATES } from './adminsSheetParser';
import { jwtAdminOrgRoleFromSheet } from './adminFeatureAccess';
import { normalizeSupervisorCodeForMatch } from './dataFilter';
import { deriveRecruitmentRole } from './recruitmentV2/roles';
import { getSessionVersion } from '@/lib/sessionVersion';
import { isAccountDisabledPermissions } from '@/lib/accountDisable';
import jwt from 'jsonwebtoken';
import { getJwtSecret } from '@/lib/jwtConfig';
import { verifyPassword } from '@/lib/passwordUtils';
import { rehashSupervisorPasswordIfNeeded, rehashAdminPasswordIfNeeded } from '@/lib/passwordRehash';

export interface AuthResult {
  success: boolean;
  error?: string;
  code?: string;
  name?: string;
  region?: string;
  email?: string;
  permissions?: string;
  /** Optional scope: supervisors' region / zone (column E in Admins sheet) */
  dataZone?: string;
  /** منصب الأدمن: كامل / مدير منطقة / مدير زون (يُشتق من شيت Admins + الصلاحيات) */
  adminOrgRole?: 'full' | 'regional' | 'zone';
  /** ربط بكود صف في شيت المشرفين لنطاق الشجرة */
  linkedSupervisorCode?: string;
  role?: 'supervisor' | 'admin' | 'recruitment_manager' | 'advertising_girl';
  token?: string;
}

// Authenticate supervisor
export async function authenticateSupervisor(code: string, password: string): Promise<AuthResult> {
  try {
    const supervisorsData = await getSheetData('المشرفين');

    if (supervisorsData.length === 0) {
      return {
        success: false,
        error: 'ورقة المشرفين غير موجودة أو فارغة في قاعدة البيانات',
      };
    }

    for (let i = 1; i < supervisorsData.length; i++) {
      const row = supervisorsData[i];

      if (!row[0] || row[0].toString().trim() === '') continue;

      const supervisorCode = row[0].toString().trim();
      const supervisorName = row[1] ? row[1].toString().trim() : '';
      const supervisorRegion = row[2] ? row[2].toString().trim() : '';
      const supervisorEmail = row[3] ? row[3].toString().trim() : '';
      const supervisorPassword = row[4] ? row[4].toString().trim() : '';

      if (normalizeSupervisorCodeForMatch(supervisorCode) === normalizeSupervisorCodeForMatch(code)) {
        if (await verifyPassword(supervisorPassword, password)) {
          void rehashSupervisorPasswordIfNeeded(supervisorCode, password, supervisorPassword);
          const sv = await getSessionVersion('supervisor', supervisorCode);
          const token = jwt.sign(
            {
              code: supervisorCode,
              name: supervisorName,
              role: 'supervisor',
              sv,
            },
            getJwtSecret(),
            { expiresIn: '7d' }
          );

          return {
            success: true,
            code: supervisorCode,
            name: supervisorName,
            region: supervisorRegion,
            email: supervisorEmail,
            role: 'supervisor',
            token,
          };
        } else {
          return {
            success: false,
            error: 'كلمة المرور غير صحيحة',
          };
        }
      }
    }

    return {
      success: false,
      error: 'كود المشرف غير مسجل في النظام',
    };
  } catch (error: any) {
    return {
      success: false,
      error: 'حدث خطأ في النظام: ' + error.toString(),
    };
  }
}

// Authenticate admin
export async function authenticateAdmin(code: string, password: string): Promise<AuthResult> {
  try {
    const explicitSpreadsheetId =
      process.env.GOOGLE_SHEETS_SPREADSHEET_ID?.trim() || process.env.GOOGLE_SHEETS_007SUP_SPREADSHEET_ID?.trim();
    const hasJsonCreds = !!(
      process.env.GOOGLE_SHEETS_007SUP_CREDENTIALS_JSON?.trim() || process.env.GOOGLE_CREDENTIALS_JSON?.trim()
    );
    const hasPathCreds = !!(
      process.env.GOOGLE_SHEETS_007SUP_CREDENTIALS_PATH?.trim() ||
      process.env.GOOGLE_SHEETS_MAIN_CREDENTIALS_PATH?.trim() ||
      process.env.GOOGLE_SERVICE_ACCOUNT_KEY_PATH?.trim()
    );
    const serviceEmail = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim();
    const privateKey = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, '\n');

    const hasClassicCreds = !!(serviceEmail && privateKey);
    const hasAnyCreds = hasJsonCreds || hasPathCreds || hasClassicCreds;

    if (!explicitSpreadsheetId || !hasAnyCreds) {
      const missing: string[] = [];
      if (!explicitSpreadsheetId) missing.push('GOOGLE_SHEETS_SPREADSHEET_ID أو GOOGLE_SHEETS_007SUP_SPREADSHEET_ID');
      if (!hasAnyCreds) {
        missing.push(
          'أحد خيارات حساب الخدمة: GOOGLE_SHEETS_007SUP_CREDENTIALS_JSON أو GOOGLE_SHEETS_007SUP_CREDENTIALS_PATH أو GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_PRIVATE_KEY'
        );
      }

      return {
        success: false,
        error:
          'إعدادات Google Sheets ناقصة على السيرفر. المتغيرات المفقودة: ' +
          missing.join('؛ ') +
          '. محلياً: أضفها في `.env.local` (أو شغّل `npm run env:pull`). على Vercel: Environment Variables ثم أعد النشر.',
      };
    }

    // Be tolerant to common Admins sheet naming differences.
    // Note: getSheetData returns [] on *any* read error (missing sheet, wrong spreadsheet ID,
    // missing permissions, invalid service account key, etc).
    let adminsData: any[][] = [];
    let usedSheetName: string | null = null;

    for (const candidate of ADMIN_SHEET_TAB_CANDIDATES) {
      const data = await getSheetData(candidate, false, `${candidate}!A:ZZ`);
      if (data.length > 0) {
        adminsData = data;
        usedSheetName = candidate;
        break;
      }
    }

    // If admin sheet can't be read, return a diagnostic error (don't auto-create to avoid side effects)
    if (adminsData.length === 0) {
      return {
        success: false,
        error:
          'تعذر قراءة ورقة الأدمن. تأكد أن اسم التبويب أحد القيم التالية: ' +
          ADMIN_SHEET_TAB_CANDIDATES.join(' / ') +
          '، وتأكد أن معرف الملف (GOOGLE_SHEETS_SPREADSHEET_ID أو GOOGLE_SHEETS_007SUP_SPREADSHEET_ID) صحيح وأن حساب الخدمة لديه صلاحية على الملف.',
      };
    }

    const { admins: parsedAdmins } = parseAdminsSheetDataMatrix(adminsData);

    for (const a of parsedAdmins) {
      if (a.code !== code) continue;
      if (isAccountDisabledPermissions(a.permissions)) {
        return {
          success: false,
          error: 'هذا الحساب معطّل — تواصل مع الأدمن',
        };
      }
      if (!(await verifyPassword(a.password, password))) {
        return {
          success: false,
          error: 'كلمة المرور غير صحيحة',
        };
      }
      void rehashAdminPasswordIfNeeded(a.code, password, a.password);
      const permissionsNorm = String(a.permissions ?? '')
        .replace(/^\uFEFF/, '')
        .trim();
      const dataZoneNorm = String(a.dataZone ?? '')
        .replace(/^\uFEFF/, '')
        .trim();
      const linkedNorm = String(a.linkedSupervisorCode ?? '')
        .replace(/^\uFEFF/, '')
        .trim();
      const adminOrgRole = jwtAdminOrgRoleFromSheet(a.adminPositionRaw, permissionsNorm);

      // أدوار التوظيف V2 (Phase 1 helper): يكفي وجود التوكن recruitment_manager
      // أو advertising_girl ضمن الصلاحيات (فاصلة/مسافة/role:…) — المطابقة
      // الحرفية القديمة كانت بتتكسر بأي صلاحية زيادة في نفس الخلية.
      // الأولوية: recruitment_manager ثم advertising_girl ثم admin.
      const v2Role = deriveRecruitmentRole(permissionsNorm);
      const jwtRole = v2Role;
      const svRole = v2Role;
      const sv = await getSessionVersion(svRole, a.code);
      // adminOrgRole للتوظيف: المدير 'full' (كما كان)، والبنت 'zone' (أضيق نطاق —
      // هي ليست أدمن أصلاً؛ القيمة خاملة لأن isGrantingAdmin يشترط role === 'admin').

      const token = jwt.sign(
        {
          code: a.code,
          name: a.name,
          role: jwtRole,
          permissions: permissionsNorm,
          dataZone: dataZoneNorm,
          adminOrgRole:
            v2Role === 'recruitment_manager' ? 'full' : v2Role === 'advertising_girl' ? 'zone' : adminOrgRole,
          linkedSupervisorCode: linkedNorm,
          sv,
        },
        getJwtSecret(),
        { expiresIn: '7d' }
      );

      return {
        success: true,
        code: a.code,
        name: a.name,
        permissions: permissionsNorm,
        dataZone: dataZoneNorm,
        adminOrgRole:
          v2Role === 'recruitment_manager' ? 'full' : v2Role === 'advertising_girl' ? 'zone' : adminOrgRole,
        linkedSupervisorCode: linkedNorm,
        role: jwtRole,
        token,
      };
    }

    return {
      success: false,
      error: usedSheetName
        ? `كود الأدمن غير مسجل في النظام (تمت القراءة من تبويب: ${usedSheetName})`
        : 'كود الأدمن غير مسجل في النظام',
    };
  } catch (error: any) {
    return {
      success: false,
      error: 'حدث خطأ في النظام: ' + error.toString(),
    };
  }
}

// Verify JWT token
export function verifyToken(token: string): any {
  try {
    return jwt.verify(token, getJwtSecret());
  } catch (error) {
    return null;
  }
}

