import { getPortalServerApiBaseUrl } from '@/lib/customer-portal';

export const dynamic = 'force-dynamic';

function status(state: 'available' | 'unavailable' | 'unknown' | 'unconfigured') {
  return Response.json({state}, {headers: {'Cache-Control':'no-store'}});
}

export async function GET() {
  const base = getPortalServerApiBaseUrl();
  if (!base) return status('unconfigured');
  try {
    const response = await fetch(new URL('/health?check=articles',base), {
      cache: 'no-store', signal: AbortSignal.timeout(5000), redirect: 'error',
    });
    const result = await response.json();
    // Older API servers only test the connection, regardless of the query.
    if (result?.check !== 'articles') return status('unknown');
    if (response.status === 503 && result.status === 'degraded') return status('unavailable');
    if (response.ok && result.status === 'ok') return status('available');
  } catch {
    // Never return upstream error details.
  }
  return status('unknown');
}
