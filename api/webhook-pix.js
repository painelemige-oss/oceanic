const { getSupabaseAdmin } = require('./_supabase');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido.' });
  }

  const secret = process.env.PIX_WEBHOOK_SECRET;
  if (secret) {
    const headerSecret = req.headers['x-webhook-secret'] || req.query.secret;
    if (headerSecret !== secret) {
      return res.status(401).json({ error: 'Não autorizado.' });
    }
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return res.status(503).json({ error: 'Supabase não configurado.' });
  }

  try {
    const payload = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const txid = payload.txid || payload.pix_txid || (payload.pix && payload.pix[0] && payload.pix[0].txid);
    const orderId = payload.order_id || payload.orderId;
    const newStatus = payload.status || 'paid';

    if (!txid && !orderId) {
      return res.status(400).json({ error: 'Informe txid ou order_id.' });
    }

    let query = supabase
      .from('orders')
      .update({
        status: newStatus,
        paid_at: newStatus === 'paid' ? new Date().toISOString() : null
      });

    if (orderId) {
      query = query.eq('id', orderId);
    } else {
      query = query.eq('pix_txid', txid);
    }

    const { data: updatedOrder, error } = await query.select('id, order_number, status').maybeSingle();

    await supabase.from('payment_logs').insert({
      order_id: updatedOrder ? updatedOrder.id : null,
      pix_txid: txid || null,
      event_type: `webhook_${newStatus}`,
      payload
    });

    if (error) {
      return res.status(500).json({ error: error.message });
    }

    return res.status(200).json({
      ok: true,
      order: updatedOrder
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
