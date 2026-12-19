const { getSupabaseAdmin } = require('./_supabase');
const { sanitizeApiKey, createNexoraPix, getNexoraPayment } = require('./_nexora');

/**
 * Endpoint principal Pix Nexora Pay (/api/pix)
 * - Funciona 100% standalone na Vercel apenas com NEXORA_API_KEY (sem precisar de banco!)
 * - Se o Supabase também estiver configurado, grava e atualiza automaticamente a tabela `orders`.
 */
module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const supabase = getSupabaseAdmin();

  // Descobre a chave Nexora: variável de ambiente da Vercel ou store_settings do Supabase
  let nexoraKey = sanitizeApiKey(process.env.NEXORA_API_KEY);
  let settings = null;

  if (supabase) {
    try {
      const { data } = await supabase
        .from('store_settings')
        .select('*')
        .eq('id', 'default')
        .maybeSingle();
      settings = data || null;
      if (!nexoraKey && settings && settings.nexora_api_key) {
        nexoraKey = sanitizeApiKey(settings.nexora_api_key);
      }
    } catch (_) {}
  }

  if (!nexoraKey) {
    return res.status(503).json({
      configured: false,
      gateway: 'nexorapay',
      error: 'Configure NEXORA_API_KEY nas Environment Variables da Vercel.'
    });
  }

  try {
    // =========================================================================
    // GET /api/pix?paymentId=...&orderId=... -> Consulta status real na NexoraPay
    // =========================================================================
    if (req.method === 'GET') {
      const paymentId = req.query.paymentId || req.query.id;
      const orderId = req.query.orderId || null;

      if (!paymentId) {
        return res.status(400).json({ error: 'Parâmetro paymentId é obrigatório.' });
      }

      const { payment, sandbox } = await getNexoraPayment({
        apiKey: nexoraKey,
        paymentId
      });

      const nexoraStatus = String(payment.status || 'pending').toLowerCase();
      const isPaid = nexoraStatus === 'succeeded' || nexoraStatus === 'paid';
      const isCanceled = nexoraStatus === 'canceled' || nexoraStatus === 'overdue' || nexoraStatus === 'failed';

      // Sincroniza no Supabase caso o banco esteja ativo
      if (supabase && (isPaid || isCanceled)) {
        try {
          const dbStatus = isPaid ? 'paid' : 'cancelled';
          let updateQuery = supabase.from('orders').update({
            status: dbStatus,
            paid_at: isPaid ? (payment.paid_at || new Date().toISOString()) : null
          });

          if (orderId) {
            updateQuery = updateQuery.eq('id', orderId);
          } else {
            updateQuery = updateQuery.eq('pix_txid', payment.id);
          }
          await updateQuery;
        } catch (_) {}
      }

      return res.status(200).json({
        configured: true,
        gateway: 'nexorapay',
        sandbox,
        paid: isPaid,
        canceled: isCanceled,
        status: nexoraStatus,
        paymentId: payment.id,
        paidAt: payment.paid_at || null
      });
    }

    // =========================================================================
    // POST /api/pix -> Cria cobrança Pix real via POST /api/v1/pix na NexoraPay
    // =========================================================================
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const items = Array.isArray(body.items) ? body.items : [];
      const sessionId = String(body.sessionId || 'sess').slice(0, 100);
      const couponCode = body.couponCode ? String(body.couponCode).toUpperCase().trim() : null;

      let subtotal = 0;
      if (items.length > 0) {
        subtotal = items.reduce((acc, item) => {
          const price = Number(item.preco) || 0;
          const qty = Math.max(1, parseInt(item.quantidade, 10) || 1);
          return acc + price * qty;
        }, 0);
      } else {
        subtotal = Number(body.total) || 59.9;
      }

      let discount = Number(body.discount) || 0;
      if (discount < 0 || discount >= subtotal) discount = 0;

      const total = Math.max(1.0, Number((subtotal - discount).toFixed(2)));
      const amountCents = Math.round(total * 100);

      // Monta descrição amigável (2 a 120 caracteres)
      let description = 'Ingressos Oceanic Aquarium';
      if (items.length > 0 && items[0].atracao) {
        const totalIngressos = items.reduce((acc, i) => acc + (parseInt(i.quantidade, 10) || 1), 0);
        description = `Oceanic Aquarium - ${totalIngressos}x ${items[0].atracao}`.slice(0, 120);
      }

      // Chave de idempotência estável por tentativa de geração de Pix (16 a 128 chars)
      const attemptKey = body.idempotencyKey || `oceanic-${sessionId.slice(-24)}-${amountCents}-${Date.now()}`;

      const { payment, sandbox } = await createNexoraPix({
        apiKey: nexoraKey,
        amountCents,
        description,
        customer: body.customer || null,
        idempotencyKey: attemptKey
      });

      const copyPaste = (payment.pix && payment.pix.copy_paste) || '';
      const qrCodeBase64 = (payment.pix && payment.pix.qr_code_base64) || null;
      const expiresAt = (payment.pix && payment.pix.expires_at) || null;

      let supabaseOrderId = null;
      let orderNumber = null;

      // Salva no Supabase se estiver configurado (opcional)
      if (supabase) {
        try {
          const { data: createdOrder } = await supabase
            .from('orders')
            .insert({
              session_id: sessionId,
              customer_name: (body.customer && body.customer.name) || null,
              customer_email: (body.customer && body.customer.email) || null,
              customer_cpf: (body.customer && body.customer.document) || null,
              customer_phone: (body.customer && body.customer.phone) || null,
              subtotal,
              discount,
              total,
              coupon_code: couponCode,
              payment_method: 'pix',
              status: 'pending',
              pix_txid: payment.id,
              pix_payload: copyPaste,
              pix_expires_at: expiresAt,
              items,
              metadata: {
                gateway: 'nexorapay',
                sandbox,
                payment_link_id: payment.payment_link_id || null,
                checkout_url: payment.checkout_url || null
              }
            })
            .select('id, order_number')
            .single();

          if (createdOrder) {
            supabaseOrderId = createdOrder.id;
            orderNumber = createdOrder.order_number;

            if (items.length > 0) {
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
            }
          }
        } catch (_) {}
      }

      return res.status(201).json({
        configured: true,
        gateway: 'nexorapay',
        sandbox,
        paymentId: payment.id,
        orderId: supabaseOrderId,
        orderNumber,
        status: payment.status || 'pending',
        amountCents: payment.amount_cents || amountCents,
        pix: {
          copyPaste,
          qrCodeBase64,
          expiresAt
        },
        checkoutUrl: payment.checkout_url || null
      });
    }

    return res.status(405).json({ error: 'Método não permitido.' });
  } catch (err) {
    return res.status(err.statusCode || 500).json({
      configured: true,
      gateway: 'nexorapay',
      error: err.message || 'Erro ao comunicar com a Nexora Pay.',
      code: err.nexoraCode || 'NEXORA_ERROR',
      requestId: err.requestId || null
    });
  }
};
