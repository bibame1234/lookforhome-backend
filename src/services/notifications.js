/**
 * Notifications SMS / WhatsApp
 * - Si Twilio n'est pas configuré : log console (mode local)
 * - Plus tard : renseigner TWILIO_* dans .env
 */

function isConfigured() {
  return !!(
    process.env.TWILIO_ACCOUNT_SID &&
    process.env.TWILIO_AUTH_TOKEN &&
    (process.env.TWILIO_WHATSAPP_FROM || process.env.TWILIO_SMS_FROM)
  );
}

/**
 * @param {string} to - numéro E.164 (+237...)
 * @param {string} message
 * @param {'WHATSAPP'|'SMS'} channel
 */
async function send(to, message, channel = 'WHATSAPP') {
  if (!to || !message) {
    return { ok: false, error: 'to/message manquants' };
  }

  if (!isConfigured()) {
    console.log(`[Notif ${channel} - DEMO] → ${to}: ${message}`);
    return { ok: true, demo: true };
  }

  try {
    const twilio = require('twilio')(
      process.env.TWILIO_ACCOUNT_SID,
      process.env.TWILIO_AUTH_TOKEN
    );
    const from =
      channel === 'SMS'
        ? process.env.TWILIO_SMS_FROM
        : process.env.TWILIO_WHATSAPP_FROM;

    const payload = {
      from: channel === 'WHATSAPP' && !String(from).startsWith('whatsapp:')
        ? `whatsapp:${from}`
        : from,
      to:
        channel === 'WHATSAPP' && !String(to).startsWith('whatsapp:')
          ? `whatsapp:${to}`
          : to,
      body: message,
    };

    const result = await twilio.messages.create(payload);
    return { ok: true, sid: result.sid };
  } catch (err) {
    console.error('[Notif error]', err.message);
    return { ok: false, error: err.message };
  }
}

module.exports = { send, isConfigured };
