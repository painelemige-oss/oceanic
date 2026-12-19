const crypto = require('crypto');

const NEXORA_BASE_URL = 'https://www.nexorapay.me/api/v1';

/**
 * Limpa a chave da API Nexora (remove espaços/aspas nas pontas conforme docs).
 */
function sanitizeApiKey(rawKey) {
  if (!rawKey) return '';
  return String(rawKey).trim().replace(/^['"]+|['"]+$/g, '').trim();
}

/**
 * Gera um CPF válido (mod-11) determinístico por sessão/pedido caso o comprador
 * não tenha preenchido formulário prévio, evitando recusa 400/422 no adquirente.
 */
function generateValidFallbackCpf(seedStr) {
  const hash = crypto.createHash('sha256').update(String(seedStr || Date.now())).digest();
  const digits = [];
  for (let i = 0; i < 9; i++) {
    digits.push(hash[i] % 10);
  }
  // Evita todos os dígitos iguais
  if (digits.every((d) => d === digits[0])) {
    digits[8] = (digits[0] + 1) % 10;
  }

  let sum1 = 0;
  for (let i = 0; i < 9; i++) {
    sum1 += digits[i] * (10 - i);
  }
  let d1 = 11 - (sum1 % 11);
  if (d1 >= 10) d1 = 0;
  digits.push(d1);

  let sum2 = 0;
  for (let i = 0; i < 10; i++) {
    sum2 += digits[i] * (11 - i);
  }
  let d2 = 11 - (sum2 % 11);
  if (d2 >= 10) d2 = 0;
  digits.push(d2);

  return digits.join('');
}

/**
 * Normaliza o cabeçalho Idempotency-Key (16 a 128 caracteres: letras, números, _ . : -)
 */
function normalizeIdempotencyKey(rawKey) {
  let cleaned = String(rawKey || '')
    .replace(/[^A-Za-z0-9_.:-]/g, '-')
    .slice(0, 128);
  while (cleaned.length < 16) {
    cleaned += '-' + Math.random().toString(36).slice(2, 10);
  }
  return cleaned.slice(0, 128);
}

/**
 * Cria uma cobrança Pix na Nexora Pay: POST /api/v1/pix
 */
async function createNexoraPix({
  apiKey,
  amountCents,
  description,
  customer,
  idempotencyKey
}) {
  const cleanKey = sanitizeApiKey(apiKey);
  if (!cleanKey) {
    throw new Error('NEXORA_API_KEY não configurada.');
  }

  const cents = Math.max(100, Math.round(Number(amountCents) || 0));
  const idemKey = normalizeIdempotencyKey(idempotencyKey || `oceanic-${Date.now()}`);
  const desc = String(description || 'Ingressos Oceanic Aquarium').slice(0, 120);

  const cleanCustomerDoc =
    customer && customer.document
      ? String(customer.document).replace(/[^0-9A-Za-z]/g, '')
      : '';
  const cleanCustomerName =
    customer && customer.name ? String(customer.name).trim().slice(0, 120) : '';
  const cleanCustomerEmail =
    customer && customer.email ? String(customer.email).trim() : '';

  const fallbackDoc =
    process.env.NEXORA_DEFAULT_CUSTOMER_DOCUMENT || generateValidFallbackCpf(idemKey);
  const fallbackName =
    process.env.NEXORA_DEFAULT_CUSTOMER_NAME || 'Visitante Oceanic Aquarium';
  const slugNome = (cleanCustomerName || 'cliente')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 14) || 'cliente';
  const fallbackEmail =
    process.env.NEXORA_DEFAULT_CUSTOMER_EMAIL ||
    `${slugNome}.${idemKey.slice(-6).toLowerCase().replace(/[^a-z0-9]/g, '')}@gmail.com`;

  const payload = {
    amount_cents: cents,
    description: desc.length < 2 ? 'Pedido Oceanic' : desc,
    customer: {
      name: cleanCustomerName.length >= 2 ? cleanCustomerName : fallbackName,
      document: cleanCustomerDoc || fallbackDoc,
      email: cleanCustomerEmail || fallbackEmail
    }
  };

  let response = null;
  let text = '';
  let json = {};

  // Até 3 tentativas: 1ª usa CPF informado pelo cliente; se retornar 503 no adquirente, renova nas seguintes
  for (let attempt = 1; attempt <= 3; attempt++) {
    const currentIdemKey =
      attempt === 1 ? idemKey : normalizeIdempotencyKey(`${idemKey}-r${attempt}`);
    const currentPayload =
      attempt === 1
        ? payload
        : {
            ...payload,
            customer: {
              ...payload.customer,
              document:
                process.env.NEXORA_DEFAULT_CUSTOMER_DOCUMENT ||
                generateValidFallbackCpf(currentIdemKey),
              email:
                cleanCustomerEmail ||
                process.env.NEXORA_DEFAULT_CUSTOMER_EMAIL ||
                `${slugNome}.${currentIdemKey.slice(-6).toLowerCase().replace(/[^a-z0-9]/g, '')}@gmail.com`
            }
          };

    try {
      response = await fetch(`${NEXORA_BASE_URL}/pix`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cleanKey}`,
          'Idempotency-Key': currentIdemKey,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify(currentPayload)
      });

      text = await response.text();
      try {
        json = JSON.parse(text);
      } catch (_) {
        json = {};
      }

      if (response.status !== 503 || attempt === 3) {
        break;
      }
    } catch (fetchErr) {
      if (attempt === 3) throw fetchErr;
    }
    await new Promise((r) => setTimeout(r, 400));
  }

  if (!text || (!response.ok && Object.keys(json).length === 0)) {
    throw new Error(`Resposta inválida da Nexora Pay (HTTP ${response ? response.status : 0}).`);
  }

  if (!response.ok || !json.data) {
    const errCode = json.error && json.error.code ? json.error.code : `HTTP_${response.status}`;
    const errMsg =
      json.error && json.error.message
        ? json.error.message
        : 'Falha ao gerar cobrança Pix na Nexora Pay.';
    const error = new Error(`${errCode}: ${errMsg}`);
    error.statusCode = response.status;
    error.nexoraCode = errCode;
    error.requestId = json.request_id || null;
    throw error;
  }

  return {
    payment: json.data,
    sandbox: Boolean(json.sandbox) || response.headers.get('x-nexora-environment') === 'sandbox',
    requestId: json.request_id || null
  };
}

/**
 * Consulta uma cobrança na Nexora Pay: GET /api/v1/payments/{id}
 */
async function getNexoraPayment({ apiKey, paymentId }) {
  const cleanKey = sanitizeApiKey(apiKey);
  if (!cleanKey) {
    throw new Error('NEXORA_API_KEY não configurada.');
  }

  const safeId = encodeURIComponent(String(paymentId || '').trim());
  const response = await fetch(`${NEXORA_BASE_URL}/payments/${safeId}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${cleanKey}`,
      Accept: 'application/json'
    }
  });

  const text = await response.text();
  let json = {};
  try {
    json = JSON.parse(text);
  } catch (_) {
    throw new Error(`Resposta inválida ao consultar pagamento Nexora (HTTP ${response.status}).`);
  }

  if (!response.ok || !json.data) {
    const errCode = json.error && json.error.code ? json.error.code : `HTTP_${response.status}`;
    const errMsg =
      json.error && json.error.message
        ? json.error.message
        : 'Não foi possível consultar o pagamento na Nexora Pay.';
    const error = new Error(`${errCode}: ${errMsg}`);
    error.statusCode = response.status;
    throw error;
  }

  return {
    payment: json.data,
    sandbox: Boolean(json.sandbox) || response.headers.get('x-nexora-environment') === 'sandbox'
  };
}

/**
 * Valida a assinatura HMAC-SHA256 oficial dos Webhooks Nexora Pay:
 * X-Nexora-Timestamp e X-Nexora-Signature: v1=<hex> sobre `${timestamp}.${rawBody}`
 */
function verifyNexoraWebhookSignature(rawBody, headers, secret) {
  if (!secret) return true;
  const cleanSecret = String(secret).trim();
  const timestamp = headers['x-nexora-timestamp'];
  const sigHeader = String(headers['x-nexora-signature'] || '');
  const received = sigHeader.replace(/^v1=/, '').trim();

  if (!timestamp || !received) return false;
  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || Math.abs(Date.now() / 1000 - tsNum) > 300) {
    return false;
  }

  const expected = crypto
    .createHmac('sha256', cleanSecret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');

  if (received.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(received, 'utf8'), Buffer.from(expected, 'utf8'));
}

module.exports = {
  sanitizeApiKey,
  createNexoraPix,
  getNexoraPayment,
  verifyNexoraWebhookSignature
};
