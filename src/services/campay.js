/**
 * Service CamerPay – MTN MoMo & Orange Money (Cameroun)
 * Doc: https://camerpay.biz/docs
 */

const BASE_URL = (process.env.CAMERPAY_BASE_URL || 'https://camerpay.biz/api').replace(/\/$/, '');

function isConfigured() {
  return !!(process.env.CAMERPAY_TOKEN && String(process.env.CAMERPAY_TOKEN).trim());
}

function authHeaders() {
  return {
    Authorization: `Bearer ${String(process.env.CAMERPAY_TOKEN).trim()}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
}

function defaultCallbackUrl() {
  if (process.env.CAMERPAY_CALLBACK_URL) {
    return process.env.CAMERPAY_CALLBACK_URL.replace(/\/$/, '');
  }
  const api = (process.env.PUBLIC_API_URL || process.env.API_URL || 'http://localhost:4000').replace(/\/$/, '');
  return `${api}/api/visits/webhook/camerpay`;
}

function defaultReturnUrl() {
  if (process.env.CAMERPAY_RETURN_URL) {
    return process.env.CAMERPAY_RETURN_URL;
  }
  const front = (process.env.FRONTEND_URL || 'http://127.0.0.1:5500/lookforhome').replace(/\/$/, '');
  return `${front}/tenant-dashboard.html#debloques`;
}

/**
 * Corps strict selon la doc CamerPay (pas de champs inventés).
 * https://camerpay.biz/docs
 */
function buildBody({ amount, phone, paymentMethod, invoiceId, description, callbackUrl, returnUrl }) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.startsWith('237') && digits.length >= 12) {
    digits = digits.slice(3);
  }
  if (digits.length !== 9) {
    throw new Error('Numéro invalide (9 chiffres MTN/Orange attendus)');
  }

  // Formats acceptés par la doc : "+237 6XX..." ou "6XXXXXXXX"
  const customer_phone = `+237${digits}`;

  const method =
    paymentMethod === 'ORANGE_MONEY' ||
    paymentMethod === 'orange_money' ||
    paymentMethod === 'ORANGE'
      ? 'orange_money'
      : 'mtn_momo';

  return {
    amount: Math.max(1, Math.round(Number(amount) || 0)),
    currency: 'XAF',
    payment_method: method,
    customer_phone,
    merchant_invoice_id: String(invoiceId || `LFH-${Date.now()}`).slice(0, 64),
    description: String(description || 'LookForHome visite').slice(0, 120),
    merchant_callback_url: callbackUrl || defaultCallbackUrl(),
    merchant_return_url: returnUrl || defaultReturnUrl(),
  };
}

async function postInitiate(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text.slice(0, 300) };
  }
  return { res, data, text };
}

async function initiatePayment({ amount, phone, paymentMethod, invoiceId, description, callbackUrl, returnUrl }) {
  if (!isConfigured()) {
    throw new Error('CAMERPAY_TOKEN manquant');
  }

  const body = buildBody({
    amount,
    phone,
    paymentMethod,
    invoiceId,
    description,
    callbackUrl,
    returnUrl,
  });

  // Endpoints documentés (ordre de tentative)
  const endpoints = [
    `${BASE_URL}/payment/initiate`,
    `${BASE_URL}/v1/payment/initiate`,
  ];

  let lastError = null;

  for (const url of endpoints) {
    console.log('[CamerPay] initiate →', url, {
      amount: body.amount,
      method: body.payment_method,
      phone: body.customer_phone,
      invoice: body.merchant_invoice_id,
      callback: body.merchant_callback_url,
    });

    try {
      const { res, data, text } = await postInitiate(url, body);

      if (res.ok && (data.success !== false)) {
        // Succès doc : transaction_uuid + pay_url
        return {
          ...data,
          transaction_uuid: data.transaction_uuid || data.uuid || data.id,
          pay_url: data.pay_url || data.redirect_url || null,
          status: data.status || 'pending',
        };
      }

      // Erreur métier lisible (400 etc.)
      if (res.status >= 400 && res.status < 500 && data.message) {
        throw new Error(String(data.message));
      }

      // 520 / HTML Cloudflare : pas de transaction créée chez eux
      if (res.status === 520 || (typeof text === 'string' && text.includes('Cloudflare'))) {
        lastError = new Error(
          'CamerPay indisponible (erreur 520). Aucune transaction créée. Réessayez plus tard ou contactez le support CamerPay.'
        );
        console.error('[CamerPay] 520/Cloudflare sur', url);
        continue;
      }

      lastError = new Error(
        (data && (data.message || data.error)) ||
          `CamerPay HTTP ${res.status}`
      );
      console.error('[CamerPay] initiate error', res.status, data);
    } catch (e) {
      if (e.message && !e.message.includes('520') && e.message.includes('Numéro')) throw e;
      lastError = e;
      console.error('[CamerPay] fetch error', url, e.message);
    }
  }

  throw lastError || new Error('CamerPay initiate échoué');
}

async function getStatus(transactionUuid) {
  const candidates = [
    `${BASE_URL}/payment/${encodeURIComponent(transactionUuid)}`,
    `${BASE_URL}/payment/status/${encodeURIComponent(transactionUuid)}`,
    `${BASE_URL}/v1/payment/${encodeURIComponent(transactionUuid)}`,
    `${BASE_URL}/transactions/${encodeURIComponent(transactionUuid)}`,
  ];
  let lastErr = null;
  for (const u of candidates) {
    try {
      const res = await fetch(u, { headers: authHeaders() });
      const data = await res.json().catch(() => ({}));
      if (res.ok) return data;
      lastErr = data.message || data.error || `HTTP ${res.status}`;
    } catch (e) {
      lastErr = e.message;
    }
  }
  throw new Error(lastErr || 'Statut CamerPay indisponible');
}

module.exports = { isConfigured, initiatePayment, getStatus, defaultCallbackUrl, defaultReturnUrl };
