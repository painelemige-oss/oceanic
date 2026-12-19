const { getSupabaseAdmin } = require('./_supabase');

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido.' });
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return res.status(503).json({
      configured: false,
      valid: false,
      message: 'Supabase não configurado.'
    });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const code = String(body.code || '').trim().toUpperCase();
    const subtotal = Number(body.subtotal) || 0;

    if (!code) {
      return res.status(400).json({ valid: false, message: 'Informe um cupom.' });
    }

    const { data, error } = await supabase.rpc('validate_coupon', {
      p_code: code,
      p_subtotal: subtotal
    });

    if (error || !data) {
      return res.status(200).json({
        configured: true,
        valid: false,
        message: `Cupom "${code}" inválido ou expirado.`
      });
    }

    return res.status(200).json({
      configured: true,
      ...data
    });
  } catch (err) {
    return res.status(500).json({
      valid: false,
      message: 'Erro ao validar cupom.'
    });
  }
};
