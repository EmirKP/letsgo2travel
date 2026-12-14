export async function boundedJson(
  request: Request,
  limit: number,
): Promise<unknown> {
  if (Number(request.headers.get("content-length")) > limit)
    throw new Error("too-large");
  const reader = request.body?.getReader();
  if (!reader) throw new Error("empty");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new Error("too-large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export type JourneyMapSource = 'default' | 'open';

/**
 * Opt-in envelope, rather than an ignorable flag. Older servers will reject a
 * new Android request as incomplete instead of issuing Apple or paid AI calls.
 * No caller can select a host or credentials. Legacy clients keep their format.
 */
export function journeyMapRequest(raw: unknown): { body: unknown; source: JourneyMapSource } {
  if (!raw || typeof raw !== 'object' || !('openMap' in raw)) return { body: raw, source: 'default' };
  const body = raw.openMap;
  if (Object.keys(raw).length !== 1 || !body || typeof body !== 'object' || Array.isArray(body) || 'openMap' in body) {
    throw new Error('invalid-map-request');
  }
  return { body, source: 'open' };
}
