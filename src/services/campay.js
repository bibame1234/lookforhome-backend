/**
 * Service Campay – MTN MoMo & Orange Money (Cameroun)
 * DEMO:  https://demo.campay.net/api
 * LIVE:  https://www.campay.net/api
 */

const BASE_URL = (process.env.CAMPAY_BASE_URL || 'https://demo.campay.net/api').replace(/\/$/, '');

let cachedToken = null;
let tokenExpiresAt = 0;

function isConfigured() {
  return !!(
    process.env.CAMPAY_TOKEN ||
    (process.env.CAMPAY_USERNAME && process.env.CAMPAY_PASSWORD)
  );
}

async function getToken() {
  // Jeton permanent (recommandé)
  if (process.env.CAMPAY_TOKEN && process.env.CAMPAY_TOKEN.trim()) {
    return process.env.CAMPAY_TOKEN.trim();
  }

  if (cachedToken && Date.now() < tokenExpiresAt - 60_000) return cachedToken;

  const username = (process.env.CAMPAY_USERNAME || '').trim();
  const password = (process.env.CAMPAY_PASSWORD || '').trim();
  if (!username || !password) {
    throw new Error('Campay non configuré (USERNAME/PASSWORD ou TOKEN manquant dans .env)');
  }

  const url = `${BASE_URL}/token/`;
  console.log('[Campay] token →', url);

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('[Campay] token error', res.status, data);
    throw new Error(
      data.message || data.detail || data.error ||
      `Token Campay impossible (HTTP ${res.status}). Vérifie USERNAME/PASSWORD et CAMPAY_BASE_URL.`
    );
  }
  cachedToken = data.token || data.access || data.access_token;
  if (!cachedToken) {
    throw new Error('Réponse token Campay sans jeton. Vérifie les identifiants.');
  }
  tokenExpiresAt = Date.now() + 55 * 60 * 1000;
  return cachedToken;
}

async function initCollect({ amount, phone, description, externalReference }) {
  const token = await getToken();

  // Téléphone : chiffres uniquement, avec 237
  let from = String(phone || '').replace(/\D/g, '');
  if (from.length === 9) from = '237' + from;
  if (!from.startsWith('237') || from.length < 12) {
    throw new Error('Numéro invalide. Utilise un numéro MTN/Orange au format 6XXXXXXXX');
  }

  // Montant entier XAF
  const amt = Math.max(1, Math.round(Number(amount) || 0));

  const body = {
    amount: String(amt),
    currency: 'XAF',
    from,
    description: String(description || 'LookForHome').slice(0, 100),
    external_reference: String(externalReference || '').slice(0, 100),
  };

  const url = `${BASE_URL}/collect/`;
  console.log('[Campay] collect →', url, { amount: body.amount, from: body.from });

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Token ${token}`,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('[Campay] collect error', res.status, data);
    const msg =
      data.message ||
      data.detail ||
      data.error ||
      (typeof data === 'object' ? JSON.stringify(data) : null) ||
      `Collecte Campay échouée (HTTP ${res.status})`;
    throw new Error(msg);
  }
  return data;
}

async function getStatus(reference) {
  const token = await getToken();
  const url = `${BASE_URL}/transaction/${encodeURIComponent(reference)}/`;
  const res = await fetch(url, {
    headers: { Authorization: `Token ${token}` },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('[Campay] status error', res.status, data);
    throw new Error(data.message || data.detail || `Statut Campay impossible (HTTP ${res.status})`);
  }
  return data;
}

module.exports = { isConfigured, getToken, initCollect, getStatus };
