const { getSupabaseAdmin } = require('./_supabase');
const { verifyNexoraWebhookSignature } = require('./_nexora');

function readRawBody(req) {
  if (typeof req.body === 'string') {
    return Promise.resolve(req.body);
  }
  if (Buffer.isBuffer(req.body)) {
    return Promise.resolve(req.body.toString('utf8'));
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    req.on('end', () => {
      if (chunks.length > 0) {
        resolve(Buffer.concat(chunks).toString('utf8'));
      } else if (req.body && typeof req.body === 'object') {
        resolve(JSON.stringify(req.body));
      } else {
        resolve('');
      }
    });
    req.on('error', reject);
  });
}

async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido.' });
  }

  try {
    const rawBody = await readRawBody(req);
    const supabase = getSupabaseAdmin();

    // Segredo do webhook Nexora (nxwhsec_...) via env ou store_settings
    let webhookSecret = process.env.NEXORA_WEBHOOK_SECRET || process.env.PIX_WEBHOOK_SECRET || '';
    if (!webhookSecret && supabase) {
      try {
        const { data: settings } = await supabase
          .from('store_settings')
          .select('nexora_webhook_secret')
          .eq('id', 'default')
          .maybeSingle();
        if (settings && settings.nexora_webhook_secret) {
          webhookSecret = settings.nexora_webhook_secret;
        }
      } catch (_) {}
    }

    // Validação oficial X-Nexora-Signature (HMAC-SHA256 sobre `${timestamp}.${rawBody}`)
    if (webhookSecret && req.headers['x-nexora-signature']) {
      const valid = verifyNexoraWebhookSignature(rawBody, req.headers, webhookSecret);
      if (!valid) {
        return res.status(401).json({ error: 'Assinatura X-Nexora-Signature inválida ou expirada.' });
      }
    }

    const payload = rawBody ? JSON.parse(rawBody) : {};
    const eventId = req.headers['x-nexora-event-id'] || payload.event_id || null;
    const eventName = String(payload.event || '').toLowerCase();
    const data = payload.data || {};
    const transactionId =
      data.transaction_id || payload.txid || payload.pix_txid || null;

    if (!transactionId) {
      return res.status(200).json({ ok: true, ignored: true, reason: 'Sem transaction_id.' });
    }

    // Mapeia eventos oficiais Nexora Pay para status do pedido
    let mappedStatus = null;
    if (eventName === 'payment.succeeded' || String(data.status || '').toUpperCase() === 'SUCCEEDED') {
      mappedStatus = 'paid';
    } else if (eventName === 'payment.canceled' || eventName === 'payment.failed') {
      mappedStatus = 'cancelled';
    } else if (eventName === 'payment.refunded') {
      mappedStatus = 'refunded';
    }

    // Se não houver Supabase configurado, confirma 200 OK para a Nexora Pay
    if (!supabase) {
      return res.status(200).json({
        ok: true,
        event: eventName || 'received',
        transactionId,
        status: mappedStatus || 'logged'
      });
    }

    // Ignora entregas duplicadas usando event_id nos logs
    if (eventId) {
      const { data: existingLog } = await supabase
        .from('payment_logs')
        .select('id')
        .eq('event_id', String(eventId))
        .maybeSingle();

      if (existingLog) {
        return res.status(200).json({ ok: true, duplicate: true, eventId });
      }
    }

    let updatedOrder = null;
    if (mappedStatus) {
      const updatePayload = {
        status: mappedStatus
      };
      if (mappedStatus === 'paid') {
        updatePayload.paid_at = new Date().toISOString();
      }

      const { data: ord } = await supabase
        .from('orders')
        .update(updatePayload)
        .eq('pix_txid', String(transactionId))
        .select('id, order_number, status')
        .maybeSingle();

      updatedOrder = ord || null;
    }

    await supabase.from('payment_logs').insert({
      order_id: updatedOrder ? updatedOrder.id : null,
      pix_txid: String(transactionId),
      event_id: eventId ? String(eventId) : null,
      event_type: eventName || `webhook_${mappedStatus || 'event'}`,
      payload
    });

    return res.status(200).json({
      ok: true,
      eventId,
      transactionId,
      order: updatedOrder
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Erro ao processar webhook Nexora Pay.' });
  }
}

module.exports = handler;
module.exports.config = {
  api: {
    bodyParser: false
  }
};
