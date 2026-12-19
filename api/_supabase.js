const { createClient } = require('@supabase/supabase-js');

function getSupabaseAdmin() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !key) {
    return null;
  }

  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  });
}

function emvField(id, value) {
  const str = String(value);
  const len = str.length < 10 ? '0' + str.length : String(str.length);
  return id + len + str;
}

function crc16CCITT(payload) {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return ('0000' + crc.toString(16).toUpperCase()).slice(-4);
}

function buildPixPayload({ amount, pixKey, merchantName, merchantCity, txid }) {
  const cleanName = String(merchantName || 'OCEANIC AQUARIUM')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .slice(0, 25);

  const cleanCity = String(merchantCity || 'BALNEARIO CAMBO')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .slice(0, 15);

  const cleanTxid = String(txid || 'OCEANIC')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 25) || '***';

  const gui = emvField('00', 'br.gov.bcb.pix');
  const keyField = emvField('01', String(pixKey || '31071677000144').trim());
  const merchantAccount = emvField('26', gui + keyField);
  const additionalData = emvField('62', emvField('05', cleanTxid));

  const withoutCrc =
    emvField('00', '01') +
    emvField('01', '12') +
    merchantAccount +
    emvField('52', '0000') +
    emvField('53', '986') +
    emvField('54', Number(amount || 59.9).toFixed(2)) +
    emvField('58', 'BR') +
    emvField('59', cleanName) +
    emvField('60', cleanCity) +
    additionalData +
    '6304';

  return withoutCrc + crc16CCITT(withoutCrc);
}

module.exports = {
  getSupabaseAdmin,
  buildPixPayload
};
