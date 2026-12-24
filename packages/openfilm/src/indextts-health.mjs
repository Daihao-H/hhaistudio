/** @param {string} base @param {number} timeoutMs */
export async function probeIndexTts(base, timeoutMs) {
  const offline = { up: false, loaded: false };
  try {
    const response = await fetch(base + '/api/v1/health', {
      headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return offline;
    const body = await response.json();
    if (typeof body?.model_loaded !== 'boolean') return offline;
    return { up: true, loaded: body.model_loaded };
  } catch {
    return offline;
  }
}
