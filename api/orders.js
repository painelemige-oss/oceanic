const { getSupabaseAdmin, buildPixPayload } = require('./_supabase');

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return res.status(503).json({
      configured: false,
      error: 'Variáveis do Supabase ainda não configuradas na Vercel.'
    });
  }

  try {
    // GET /api/orders?id=... -> Verifica status do pagamento Pix
    if (req.method === 'GET') {
      const orderId = req.query.id;
      if (!orderId) {
        return res.status(400).json({ error: 'Parâmetro id é obrigatório.' });
      }

      const { data: order, error } = await supabase
        .from('orders')
        .select('id, order_number, status, total, pix_payload, pix_expires_at, paid_at')
        .eq('id', orderId)
        .single();

      if (error || !order) {
        return res.status(404).json({ error: 'Pedido não encontrado.' });
      }

      return res.status(200).json({
        configured: true,
        order
      });
    }

    // POST /api/orders -> Cria novo pedido Pix no Supabase
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const items = Array.isArray(body.items) ? body.items : [];
      const sessionId = String(body.sessionId || '').slice(0, 100) || null;
      const couponCode = body.couponCode ? String(body.couponCode).toUpperCase().trim() : null;

      if (items.length === 0) {
        return res.status(400).json({ error: 'Carrinho vazio.' });
      }

      // Carrega configurações Pix da tabela store_settings
      const { data: settings } = await supabase
        .from('store_settings')
        .select('*')
        .eq('id', 'default')
        .maybeSingle();

      const pixKey = (settings && settings.pix_key) || process.env.PIX_KEY || '31071677000144';
      const merchantName = (settings && settings.pix_merchant_name) || process.env.PIX_MERCHANT_NAME || 'OCEANIC AQUARIUM';
      const merchantCity = (settings && settings.pix_merchant_city) || process.env.PIX_MERCHANT_CITY || 'BALNEARIO CAMBO';
      const expSeconds = (settings && Number(settings.pix_expiration_seconds)) || 150;

      const subtotal = items.reduce((acc, item) => {
        const price = Number(item.preco) || 0;
        const qty = Math.max(1, parseInt(item.quantidade, 10) || 1);
        return acc + price * qty;
      }, 0);

      let discount = Number(body.discount) || 0;
      if (discount < 0 || discount > subtotal) discount = 0;
      const total = Math.max(0.01, Number((subtotal - discount).toFixed(2)));

      const suffix = Math.floor(100000 + Math.random() * 900000);
      const txid = `OA${Date.now().toString().slice(-8)}${suffix}`.slice(0, 25);
      const pixPayload = buildPixPayload({
        amount: total,
        pixKey,
        merchantName,
        merchantCity,
        txid
      });

      const expiresAt = new Date(Date.now() + expSeconds * 1000).toISOString();

      const { data: createdOrder, error: orderError } = await supabase
        .from('orders')
        .insert({
          session_id: sessionId,
          customer_name: body.customerName || null,
          customer_email: body.customerEmail || null,
          customer_cpf: body.customerCpf || null,
          customer_phone: body.customerPhone || null,
          subtotal,
          discount,
          total,
          coupon_code: couponCode,
          payment_method: 'pix',
          status: 'pending',
          pix_txid: txid,
          pix_payload: pixPayload,
          pix_expires_at: expiresAt,
          items
        })
        .select('id, order_number, status, total, pix_txid, pix_payload, pix_expires_at')
        .single();

      if (orderError) {
        return res.status(500).json({ error: orderError.message });
      }

      // Insere itens detalhados na tabela order_items
      const orderItemsRows = items.map((item) => {
        const unitPrice = Number(item.preco) || 0;
        const quantity = Math.max(1, parseInt(item.quantidade, 10) || 1);
        return {
          order_id: createdOrder.id,
          ticket_code: String(item.id || 'ON0857'),
          attraction_name: String(item.atracao || 'PASSAPORTE DE NATAL 4 PARQUES'),
          ticket_name: String(item.nome || 'PASSAPORTE DA DIVERSÃO'),
          visit_date: String(item.dataVisita || ''),
          unit_price: unitPrice,
          quantity,
          total_price: Number((unitPrice * quantity).toFixed(2))
        };
      });

      await supabase.from('order_items').insert(orderItemsRows);

      return res.status(201).json({
        configured: true,
        order: createdOrder,
        expirationSeconds: expSeconds
      });
    }

    return res.status(405).json({ error: 'Método não permitido.' });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Erro interno no servidor.' });
  }
};
