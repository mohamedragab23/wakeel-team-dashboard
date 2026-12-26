// A valid Cloudflare expiry does not guarantee that the Okta session is valid.
function classifyRecentAuthFailure(text, now = Date.now()) {
  for (const line of text.split(/\r?\n/).reverse()) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (!['rooster_live_sync_ok', 'rooster_live_sync_failed', 'rooster_live_deep_refresh_failed'].includes(event.message)) continue;
    const age = now - Date.parse(event.ts);
    if (!Number.isFinite(age) || age < 0) continue;
    if (age > 30 * 60_000) continue;
    if (event.message === 'rooster_live_sync_ok') return false;
    if (/cookie|auth|session|html|login_form_required|\b401\b|\b403\b/i.test(String(event.error || '') + ' ' + String(event.reason || ''))) return true;
    // A later network error must not hide an earlier request to log in.
  }
  return false;
}
module.exports = { classifyRecentAuthFailure };
