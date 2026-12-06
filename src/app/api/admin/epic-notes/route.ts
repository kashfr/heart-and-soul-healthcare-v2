import { requireRole, AdminAuthError } from '@/lib/adminAuthGuard';
import { EpicReadError, openEpicSession, readCamilaNotes } from '@/lib/epicSandboxReader';

import { epicTrainingEnabled, validChartId } from '@/lib/epicChart';
import { readEpicChart } from '@/lib/epicChartReader';
import { fileEpicChart } from '@/lib/epicChartStore';

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request: Request) {
  if (!epicTrainingEnabled) return reply({ error: 'Epic training import is unavailable.' }, 404);
  try {
    const caller = await requireRole(request, ['admin']);
    const clientId = process.env.EPIC_SANDBOX_CLIENT_ID;
    const redirectUri = process.env.EPIC_SANDBOX_REDIRECT_URI;
    if (!clientId || !redirectUri) return reply({ error: 'Epic sign-in has not been configured.' }, 503);
    const body = await request.json().catch(() => null);
    if (typeof body?.code !== 'string' || !body.code || body.code.length > 8192 ||
        typeof body.verifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(body.verifier)) {
      return reply({ error: 'The sign-in response was incomplete. Connect again.' }, 400);
    }
    if (body.operation === 'file') {
      if (body.chartId !== null && !validChartId(body.chartId)) return reply({ error: 'Invalid destination chart.' }, 400);
      const session = await openEpicSession(body.code, body.verifier, clientId, redirectUri);
      const source = await readEpicChart(session);
      return reply(await fileEpicChart(source, body.chartId, caller));
    }
    const notes = await readCamilaNotes(body.code, body.verifier, clientId, redirectUri);
    return reply({ notes });
  } catch (error) {
    if (error instanceof AdminAuthError) return reply({ error: error.message }, error.status);
    return reply({ error: error instanceof EpicReadError ? error.message : 'Unable to read from Epic. Connect again.' }, 502);
  }
}
