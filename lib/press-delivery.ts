import { createHash } from 'node:crypto';

// Only the API operator configures destinations. Resolve again at send time so a
// queued issue cannot silently follow a changed destination or a revoked binding.
function resolveDelivery(watchId: string, tokenHash: string) {
  const config = process.env.WPR_REPORT_DELIVERIES;
  if (!config || !watchId || !tokenHash) return;
  try {
    const rows: unknown = JSON.parse(config);
    if (!Array.isArray(rows)) return;
    const matches = rows.filter(row => row?.watchId === watchId && row.tokenHash === tokenHash);
    if (matches.length !== 1) return;

    const { url, label, secret } = matches[0];
    if (typeof label !== 'string' || !label.trim() || label.length > 100 ||
        /[\u0000-\u001f\u007f]|:\/\//.test(label)) return;
    if (typeof secret !== 'string' || !/^[\x21-\x7e]+$/.test(secret)) return;
    if (typeof url !== 'string' || !/^https:\/\/[^/?#@]+(?:[/?]|$)/i.test(url) ||
        /[\\#\s\u0000-\u001f\u007f]/.test(url)) return;
    const endpoint = new URL(url);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash) return;
    const id = createHash('sha256')
      .update(JSON.stringify([watchId, tokenHash, endpoint.href, label.trim()]))
      .digest('hex');
    return { id, label: label.trim(), url: endpoint.href, secret };
  } catch {
    return;
  }
}

export function deliveryTarget(watchId: string, tokenHash: string): {label: string; id: string} | undefined {
  const target = resolveDelivery(watchId, tokenHash);
  if (target) return { label: target.label, id: target.id };
}

export async function deliverBrief(
  watchId: string, tokenHash: string, targetId: string, key: string, payload: unknown
): Promise<boolean> {
  return (await deliverBriefWithReceipt(watchId,tokenHash,targetId,key,payload)).ok;
}

// Timestamp the HTTPS response before persistence. This proves endpoint acceptance
// only, not a person reading a message or a downstream viewer publishing the file.
export async function deliverBriefWithReceipt(
  watchId:string,tokenHash:string,targetId:string,key:string,payload:unknown,
):Promise<{ok:boolean;at:number;status?:number}> {
  const target = resolveDelivery(watchId, tokenHash);
  if (!target || target.id !== targetId || !key.trim() || /[\u0000-\u001f\u007f]/.test(key)) return {ok:false,at:Date.now()};
  try {
    const body = JSON.stringify(payload);
    if (body === undefined) return {ok:false,at:Date.now()};
    const response = await fetch(target.url, {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(10_000),
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + target.secret,
        'Idempotency-Key': /^[\x21-\x7e]+$/.test(key) ? key : encodeURIComponent(key),
      },
      body,
    });
    const at=Date.now();
    void response.body?.cancel().catch(() => {});
    return {ok:response.status >= 200 && response.status < 300,at,status:response.status};
  } catch {
    // Fetch errors can include the destination URL. The scheduler needs only the outcome.
    return {ok:false,at:Date.now()};
  }
}
