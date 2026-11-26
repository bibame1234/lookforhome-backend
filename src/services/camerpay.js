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

async function initiatePayment({ amount, phone, paymentMethod, invoiceId, description, callbackUrl, returnUrl }) {
  let customerPhone = String(phone || '').replace(/\D/g, '');
  if (customerPhone.length === 9) customerPhone = '237' + customerPhone;
  if (!customerPhone.startsWith('237') || customerPhone.length < 12) {
    throw new Error('Numéro invalide (9 chiffres MTN/Orange attendus)');
  }
  const phoneFmt = `+${customerPhone}`;

  const method =
    paymentMethod === 'ORANGE_MONEY' || paymentMethod === 'orange_money'
      ? 'orange_money'
      : 'mtn_momo';

  const body = {
    amount: Math.max(1, Math.round(Number(amount) || 0)),
    currency: 'XAF',
    payment_method: method,
    method: method,
    customer_phone: phoneFmt,
    merchant_invoice_id: String(invoiceId || `LFH-${Date.now()}`).slice(0, 64),
    description: String(description || 'LookForHome').slice(0, 120),
    // Obligatoires côté CamerPay
    merchant_callback_url: callbackUrl || defaultCallbackUrl(),
    merchant_return_url: returnUrl || defaultReturnUrl(),
  };

  // Alias parfois acceptés
  body.callback_url = body.merchant_callback_url;
  body.return_url = body.merchant_return_url;

  const url = `${BASE_URL}/payment/initiate`;
  console.log('[CamerPay] initiate →', url, {
    amount: body.amount,
    method,
    phone: phoneFmt,
    callback: body.merchant_callback_url,
    return: body.merchant_return_url,
  });

  const res = await fetch(url, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('[CamerPay] initiate error', res.status, data);
    const msg =
      (typeof data === 'object' && (data.message || data.error || JSON.stringify(data))) ||
      `CamerPay initiate échoué (HTTP ${res.status})`;
    throw new Error(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }
  return data;
}

async function getStatus(transactionUuid) {
  const candidates = [
    `${BASE_URL}/payment/${encodeURIComponent(transactionUuid)}`,
    `${BASE_URL}/payment/status/${encodeURIComponent(transactionUuid)}`,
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

module.exports = { isConfigured, initiatePayment, getStatus };
