import 'server-only';
import { isAssistantRole } from '@/lib/roles';
import { adminAuth, adminDb } from './firebaseAdmin';
import type { Role, UserProfile } from './auth';
import { getAssistantClientGrant } from './assistantClientAccess';
import { getServerSettings } from './settingsServer';

export interface AuthedCaller {
  uid: string;
  email: string | null;
  role: Role;
  profile: UserProfile;
}

export class AdminAuthError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * Verify the ID token from the Authorization header and load the caller's
 * role from Firestore. Throws AdminAuthError if missing/invalid/forbidden.
 */
export async function requireRole(
  request: Request,
  allow: Role[]
): Promise<AuthedCaller> {
  const tokenHeader = process.env.NEXT_PUBLIC_PREVIEW_IAP === 'true' ? 'x-portal-authorization' : 'authorization';
  const authHeader = request.headers.get(tokenHeader) || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    throw new AdminAuthError(401, 'Missing Authorization bearer token.');
  }
  const idToken = match[1].trim();

  let decoded;
  try {
    decoded = await adminAuth().verifyIdToken(idToken);
  } catch {
    throw new AdminAuthError(401, 'Invalid or expired session. Please sign in again.');
  }

  const uid = decoded.uid;
  const profileSnap = await adminDb().collection('users').doc(uid).get().catch((error: unknown) => {
    if (process.env.NODE_ENV === 'development' && error instanceof Error &&
        /could not load the default credentials|\binvalid_rapt\b/i.test(error.message)) {
      console.warn('Local preview credentials need attention. Run gcloud auth application-default login and restart the preview server.');
      throw new AdminAuthError(503, 'The local preview server needs to reconnect to Google. Your staff sign-in is still valid. Ask the preview owner to reconnect the server, then retry.');
    }
    throw error;
  });
  if (!profileSnap.exists) {
    throw new AdminAuthError(403, 'Your account has no staff profile.');
  }
  const profile = profileSnap.data() as UserProfile;

  if (profile.active === false) {
    throw new AdminAuthError(403, 'Your account is deactivated.');
  }

  if (!allow.includes(profile.role)) {
    throw new AdminAuthError(403, 'You do not have permission to perform this action.');
  }

  return {
    uid,
    email: decoded.email ?? null,
    role: profile.role,
    profile,
  };
}

/**
 * Staff (admin, supervisor) or a virtual assistant the owner granted client
 * access under Settings > Assistant Client Access. The grant is read live
 * from settings on every call; `write` also requires its editInfo flag. A
 * DELETE is never an assistant's, whatever the grant says: she maintains
 * records, she does not erase them.
 */
export async function requireStaffOrAssistant(
  request: Request,
  options: { write?: boolean } = {},
): Promise<AuthedCaller> {
  const caller = await requireRole(request, ['admin', 'supervisor', 'va', 'assistant']);
  if (!isAssistantRole(caller.role)) return caller;
  if (request.method.toUpperCase() === 'DELETE') {
    throw new AdminAuthError(403, 'Assistants cannot delete records.');
  }
  const grant = getAssistantClientGrant((await getServerSettings()).assistantClients, caller.uid, caller.role);
  if (!grant) {
    throw new AdminAuthError(403, 'Client access has not been enabled for your account.');
  }
  if (options.write && !grant.editInfo) {
    throw new AdminAuthError(403, 'Editing client information is not enabled for your account.');
  }
  return caller;
}
