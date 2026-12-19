-- ============================================================================
-- OCEANIC AQUARIUM - SCHEMA SQL COMPLETO PARA SUPABASE (POSTGRESQL)
-- Como usar: Copie todo este conteúdo, cole no "SQL Editor" do Supabase e clique em "Run".
-- Script 100% idempotente (pode ser executado mais de uma vez sem gerar erros).
-- ============================================================================

-- 1. EXTENSÕES
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 2. FUNÇÃO AUXILIAR DE UPDATED_AT
-- ============================================================================
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- ============================================================================
-- 3. CONFIGURAÇÕES DA LOJA & PIX (store_settings)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.store_settings (
  id VARCHAR(50) PRIMARY KEY DEFAULT 'default',
  store_name VARCHAR(150) NOT NULL DEFAULT 'Oceanic Aquarium',
  pix_key VARCHAR(150) NOT NULL DEFAULT '31071677000144',
  pix_merchant_name VARCHAR(25) NOT NULL DEFAULT 'OCEANIC AQUARIUM',
  pix_merchant_city VARCHAR(15) NOT NULL DEFAULT 'BALNEARIO CAMBO',
  pix_expiration_seconds INTEGER NOT NULL DEFAULT 300,
  nexora_api_key TEXT DEFAULT '',
  nexora_webhook_secret TEXT DEFAULT '',
  whatsapp_number VARCHAR(30) DEFAULT '',
  facebook_pixel_id VARCHAR(100) DEFAULT '',
  facebook_access_token TEXT DEFAULT '',
  facebook_test_code VARCHAR(100) DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_store_settings_updated_at ON public.store_settings;
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS nexora_api_key TEXT DEFAULT '';
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS nexora_webhook_secret TEXT DEFAULT '';
CREATE TRIGGER trg_store_settings_updated_at
  BEFORE UPDATE ON public.store_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 4. BANNERS DA VITRINE (banners)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.banners (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(100) NOT NULL UNIQUE,
  title VARCHAR(200) NOT NULL,
  desktop_image_url TEXT NOT NULL,
  mobile_image_url TEXT NOT NULL,
  link_url TEXT NOT NULL,
  order_index INTEGER NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 5. ATRAÇÕES / CARDS DA VITRINE (attractions)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.attractions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(30) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  slug VARCHAR(150) NOT NULL UNIQUE,
  description TEXT,
  card_image_url TEXT NOT NULL,
  page_url TEXT NOT NULL,
  price NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
  original_price NUMERIC(10, 2),
  included_parks JSONB NOT NULL DEFAULT '[]'::jsonb,
  active BOOLEAN NOT NULL DEFAULT true,
  order_index INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_attractions_updated_at ON public.attractions;
CREATE TRIGGER trg_attractions_updated_at
  BEFORE UPDATE ON public.attractions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 6. TIPOS DE INGRESSO POR ATRAÇÃO (ticket_types)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.ticket_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_code VARCHAR(30) NOT NULL UNIQUE,
  attraction_id UUID REFERENCES public.attractions(id) ON DELETE CASCADE,
  attraction_name VARCHAR(200) NOT NULL,
  name VARCHAR(250) NOT NULL,
  price NUMERIC(10, 2) NOT NULL,
  max_per_order INTEGER NOT NULL DEFAULT 25,
  is_promotional BOOLEAN NOT NULL DEFAULT true,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_ticket_types_updated_at ON public.ticket_types;
CREATE TRIGGER trg_ticket_types_updated_at
  BEFORE UPDATE ON public.ticket_types
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 7. CUPONS DE DESCONTO (coupons)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.coupons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(50) NOT NULL UNIQUE,
  discount_type VARCHAR(20) NOT NULL DEFAULT 'percentage'
    CHECK (discount_type IN ('percentage', 'fixed')),
  discount_value NUMERIC(10, 2) NOT NULL CHECK (discount_value > 0),
  min_order_value NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
  max_uses INTEGER,
  used_count INTEGER NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT true,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 8. CARRINHO POR SESSÃO (cart_items)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.cart_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id VARCHAR(100) NOT NULL,
  ticket_code VARCHAR(30) NOT NULL,
  attraction_name VARCHAR(200) NOT NULL,
  ticket_name VARCHAR(250) NOT NULL,
  visit_date VARCHAR(20) NOT NULL,
  unit_price NUMERIC(10, 2) NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (session_id, ticket_code, visit_date)
);

DROP TRIGGER IF EXISTS trg_cart_items_updated_at ON public.cart_items;
CREATE TRIGGER trg_cart_items_updated_at
  BEFORE UPDATE ON public.cart_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 9. PEDIDOS E PAGAMENTOS PIX (orders)
-- ============================================================================
CREATE SEQUENCE IF NOT EXISTS public.order_number_seq START 10001;

CREATE OR REPLACE FUNCTION public.generate_order_number()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.order_number IS NULL OR BTRIM(NEW.order_number) = '' THEN
    NEW.order_number := 'OA-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' || NEXTVAL('public.order_number_seq')::TEXT;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS public.orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number VARCHAR(40) NOT NULL UNIQUE,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  session_id VARCHAR(100),
  customer_name VARCHAR(150),
  customer_email VARCHAR(200),
  customer_cpf VARCHAR(20),
  customer_phone VARCHAR(30),
  subtotal NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
  discount NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
  total NUMERIC(10, 2) NOT NULL,
  coupon_code VARCHAR(50),
  payment_method VARCHAR(30) NOT NULL DEFAULT 'pix'
    CHECK (payment_method IN ('pix', 'credit_card')),
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'paid', 'expired', 'cancelled', 'refunded')),
  pix_txid VARCHAR(60),
  pix_payload TEXT,
  pix_expires_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_orders_generate_number ON public.orders;
CREATE TRIGGER trg_orders_generate_number
  BEFORE INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.generate_order_number();

DROP TRIGGER IF EXISTS trg_orders_updated_at ON public.orders;
CREATE TRIGGER trg_orders_updated_at
  BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================================
-- 10. ITENS DO PEDIDO (order_items)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  ticket_code VARCHAR(30) NOT NULL,
  attraction_name VARCHAR(200) NOT NULL,
  ticket_name VARCHAR(250) NOT NULL,
  visit_date VARCHAR(20) NOT NULL,
  unit_price NUMERIC(10, 2) NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  total_price NUMERIC(10, 2) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 11. LOGS DE PAGAMENTO / WEBHOOKS PIX (payment_logs)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.payment_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  pix_txid VARCHAR(60),
  event_id VARCHAR(100),
  event_type VARCHAR(60) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.payment_logs ADD COLUMN IF NOT EXISTS event_id VARCHAR(100);
CREATE INDEX IF NOT EXISTS idx_payment_logs_event_id ON public.payment_logs(event_id);

-- ============================================================================
-- 12. USUÁRIOS ADMINISTRADORES (admin_users)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.admin_users (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email VARCHAR(200) NOT NULL UNIQUE,
  role VARCHAR(20) NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'editor')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 13. ÍNDICES DE PERFORMANCE
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_banners_active_order ON public.banners(active, order_index);
CREATE INDEX IF NOT EXISTS idx_attractions_slug ON public.attractions(slug);
CREATE INDEX IF NOT EXISTS idx_attractions_active_order ON public.attractions(active, order_index);
CREATE INDEX IF NOT EXISTS idx_ticket_types_attraction ON public.ticket_types(attraction_id);
CREATE INDEX IF NOT EXISTS idx_ticket_types_code ON public.ticket_types(ticket_code);
CREATE INDEX IF NOT EXISTS idx_coupons_code ON public.coupons(code);
CREATE INDEX IF NOT EXISTS idx_cart_items_session ON public.cart_items(session_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_session ON public.orders(session_id);
CREATE INDEX IF NOT EXISTS idx_orders_pix_txid ON public.orders(pix_txid);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON public.orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_order_items_order_id ON public.order_items(order_id);

-- ============================================================================
-- 14. FUNÇÕES RPC (VALIDAÇÃO DE CUPOM E CONSULTA DE STATUS PIX)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.validate_coupon(p_code TEXT, p_subtotal NUMERIC)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_coupon public.coupons%ROWTYPE;
  v_discount NUMERIC(10, 2);
  v_final NUMERIC(10, 2);
BEGIN
  SELECT *
    INTO v_coupon
    FROM public.coupons
   WHERE UPPER(code) = UPPER(BTRIM(COALESCE(p_code, '')))
     AND active = true
   LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'valid', false,
      'message', format('Cupom "%s" inválido ou expirado.', UPPER(BTRIM(COALESCE(p_code, ''))))
    );
  END IF;

  IF v_coupon.expires_at IS NOT NULL AND v_coupon.expires_at < NOW() THEN
    RETURN jsonb_build_object(
      'valid', false,
      'message', 'Este cupom já expirou.'
    );
  END IF;

  IF v_coupon.max_uses IS NOT NULL AND v_coupon.used_count >= v_coupon.max_uses THEN
    RETURN jsonb_build_object(
      'valid', false,
      'message', 'Limite de uso deste cupom atingido.'
    );
  END IF;

  IF COALESCE(p_subtotal, 0) < v_coupon.min_order_value THEN
    RETURN jsonb_build_object(
      'valid', false,
      'message', format('Valor mínimo para este cupom: R$ %s.', REPLACE(TO_CHAR(v_coupon.min_order_value, 'FM999990D00'), '.', ','))
    );
  END IF;

  IF v_coupon.discount_type = 'percentage' THEN
    v_discount := ROUND((COALESCE(p_subtotal, 0) * v_coupon.discount_value / 100.0)::NUMERIC, 2);
  ELSE
    v_discount := LEAST(v_coupon.discount_value, COALESCE(p_subtotal, 0));
  END IF;

  v_final := GREATEST(0.01, ROUND((COALESCE(p_subtotal, 0) - v_discount)::NUMERIC, 2));

  RETURN jsonb_build_object(
    'valid', true,
    'code', v_coupon.code,
    'discount_type', v_coupon.discount_type,
    'discount_value', v_coupon.discount_value,
    'discount_amount', v_discount,
    'final_total', v_final,
    'message', format('Cupom "%s" aplicado com sucesso!', v_coupon.code)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.check_order_status(p_order_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order RECORD;
BEGIN
  SELECT id, order_number, status, total, paid_at, pix_expires_at
    INTO v_order
    FROM public.orders
   WHERE id = p_order_id
   LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  RETURN jsonb_build_object(
    'found', true,
    'id', v_order.id,
    'order_number', v_order.order_number,
    'status', v_order.status,
    'total', v_order.total,
    'paid_at', v_order.paid_at,
    'pix_expires_at', v_order.pix_expires_at
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.validate_coupon(TEXT, NUMERIC) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.check_order_status(UUID) TO anon, authenticated, service_role;

-- ============================================================================
-- 15. ROW LEVEL SECURITY (RLS) E POLÍTICAS
-- ============================================================================
ALTER TABLE public.store_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.banners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attractions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ticket_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cart_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;

-- Leitura pública de catálogo
DROP POLICY IF EXISTS "banners_public_select" ON public.banners;
CREATE POLICY "banners_public_select"
  ON public.banners FOR SELECT
  USING (active = true);

DROP POLICY IF EXISTS "attractions_public_select" ON public.attractions;
CREATE POLICY "attractions_public_select"
  ON public.attractions FOR SELECT
  USING (active = true);

DROP POLICY IF EXISTS "ticket_types_public_select" ON public.ticket_types;
CREATE POLICY "ticket_types_public_select"
  ON public.ticket_types FOR SELECT
  USING (active = true);

-- Carrinho de sessão (leitura e escrita anônima para checkout rápido)
DROP POLICY IF EXISTS "cart_items_session_all" ON public.cart_items;
CREATE POLICY "cart_items_session_all"
  ON public.cart_items FOR ALL
  USING (true)
  WITH CHECK (true);

-- Criação e consulta de pedidos no checkout Pix
DROP POLICY IF EXISTS "orders_checkout_insert" ON public.orders;
CREATE POLICY "orders_checkout_insert"
  ON public.orders FOR INSERT
  WITH CHECK (true);

DROP POLICY IF EXISTS "orders_checkout_select" ON public.orders;
CREATE POLICY "orders_checkout_select"
  ON public.orders FOR SELECT
  USING (auth.uid() = user_id OR session_id IS NOT NULL);

DROP POLICY IF EXISTS "order_items_checkout_insert" ON public.order_items;
CREATE POLICY "order_items_checkout_insert"
  ON public.order_items FOR INSERT
  WITH CHECK (true);

DROP POLICY IF EXISTS "order_items_checkout_select" ON public.order_items;
CREATE POLICY "order_items_checkout_select"
  ON public.order_items FOR SELECT
  USING (true);

-- ============================================================================
-- 16. SEED DATA (DADOS INICIAIS DO OCEANIC AQUARIUM)
-- ============================================================================

-- Configurações padrão da loja & Pix
INSERT INTO public.store_settings (
  id,
  store_name,
  pix_key,
  pix_merchant_name,
  pix_merchant_city,
  pix_expiration_seconds,
  whatsapp_number
) VALUES (
  'default',
  'Oceanic Aquarium',
  '31071677000144',
  'OCEANIC AQUARIUM',
  'BALNEARIO CAMBO',
  300,
  ''
)
ON CONFLICT (id) DO NOTHING;

-- Banners principais (Desktop + Mobile)
INSERT INTO public.banners (
  slug,
  title,
  desktop_image_url,
  mobile_image_url,
  link_url,
  order_index,
  active
) VALUES
  (
    'banner-passaporte-5-parques',
    'Passaporte da Diversão VIP Natal - Compre 2 Visite 5 + Space Adventure (R$ 69,90)',
    'assets/banners/banner-1-desktop.png',
    'assets/banners/banner-1-mobile.png',
    'passaporte-natal-5-parques.html',
    1,
    true
  ),
  (
    'banner-passaporte-4-parques',
    'Passaporte da Diversão VIP Natal - Compre 2 Visite 4 (R$ 59,90)',
    'assets/banners/banner-2-desktop.png',
    'assets/banners/banner-2-mobile.png',
    'passaporte-natal-4-parques.html',
    2,
    true
  )
ON CONFLICT (slug) DO UPDATE SET
  title = EXCLUDED.title,
  desktop_image_url = EXCLUDED.desktop_image_url,
  mobile_image_url = EXCLUDED.mobile_image_url,
  link_url = EXCLUDED.link_url,
  order_index = EXCLUDED.order_index,
  active = EXCLUDED.active;

-- Atrações / Cards da vitrine
INSERT INTO public.attractions (
  code,
  name,
  slug,
  description,
  card_image_url,
  page_url,
  price,
  original_price,
  included_parks,
  active,
  order_index
) VALUES
  (
    '339',
    'PASSAPORTE DE NATAL 4 PARQUES',
    'passaporte-natal-4-parques',
    'Passaporte da Diversão VIP Natal - Compre 2 Visite 4 por apenas R$ 59,90. Válido por 12 meses.',
    'assets/cards/card-1-passaporte-4-parques.png',
    'passaporte-natal-4-parques.html',
    59.90,
    439.60,
    '[
      "PASSAPORTE OCEANIC AQUARIUM NATAL",
      "PASSAPORTE AVENTURA JURASSICA NATAL",
      "PASSAPORTE CLASSIC CAR NATAL",
      "PASSAPORTE AVENTURA PIRATA NATAL",
      "PASSAPORTE CINEMA 3D NATAL",
      "CORTESIA TRASLADO BYBUS NATAL"
    ]'::jsonb,
    true,
    1
  ),
  (
    '342',
    'PASSAPORTE DE NATAL 5 PARQUES',
    'passaporte-natal-5-parques',
    'Passaporte da Diversão VIP Natal - Compre 2 Visite 5 + Space Adventure por apenas R$ 69,90. Válido por 12 meses.',
    'assets/cards/card-2-passaporte-5-parques.png',
    'passaporte-natal-5-parques.html',
    69.90,
    529.40,
    '[
      "PASSAPORTE OCEANIC AQUARIUM NATAL",
      "PASSAPORTE AVENTURA JURASSICA NATAL",
      "PASSAPORTE CLASSIC CAR NATAL",
      "PASSAPORTE AVENTURA PIRATA NATAL",
      "PASSAPORTE SPACE ADVENTURE NATAL",
      "PASSAPORTE CINEMA 3D NATAL",
      "CORTESIA TRASLADO BYBUS NATAL"
    ]'::jsonb,
    true,
    2
  ),
  (
    '343',
    'INGRESSO NATAL OCEANIC AQUARIUM',
    'avulso-natal-aquario',
    'Ingresso Oceanic Aquarium Natal - Compre 1 Ganhe +2 (Classic Car Show + Aventura Pirata grátis) por apenas R$ 69,90.',
    'assets/cards/card-3-ingresso-natal-aquario.png',
    'oceanic-aquarium-natal.html',
    69.90,
    259.90,
    '[
      "INGRESSO OCEANIC AQUARIUM NATAL",
      "CORTESIA CLASSIC CAR NATAL",
      "CORTESIA AVENTURA PIRATA NATAL"
    ]'::jsonb,
    true,
    3
  ),
  (
    '344',
    'OCEANIC AQUARIUM - MEIA-ENTRADA E TARIFAS ESPECIAIS',
    'avulso-aquario-meia',
    'Ingressos meia-entrada e tarifas especiais Oceanic Aquarium.',
    'assets/cards/card-4-meia-entrada.png',
    'passaporte-natal-4-parques.html',
    59.90,
    119.80,
    '["INGRESSO OCEANIC AQUARIUM MEIA-ENTRADA"]'::jsonb,
    true,
    4
  ),
  (
    '345',
    'REAGENDAMENTO DE BILHETE',
    'reagendamento-bilhete',
    'Reagendamento de bilhetes adquiridos nos canais oficiais.',
    'assets/cards/card-5-reagendamento.png',
    '#reagendamento',
    0.00,
    NULL,
    '[]'::jsonb,
    true,
    5
  )
ON CONFLICT (code) DO UPDATE SET
  name = EXCLUDED.name,
  slug = EXCLUDED.slug,
  description = EXCLUDED.description,
  card_image_url = EXCLUDED.card_image_url,
  page_url = EXCLUDED.page_url,
  price = EXCLUDED.price,
  original_price = EXCLUDED.original_price,
  included_parks = EXCLUDED.included_parks,
  active = EXCLUDED.active,
  order_index = EXCLUDED.order_index;

-- Tipos de ingressos das páginas de compra
INSERT INTO public.ticket_types (
  ticket_code,
  attraction_id,
  attraction_name,
  name,
  price,
  max_per_order,
  is_promotional,
  active
)
SELECT
  t.ticket_code,
  a.id,
  t.attraction_name,
  t.name,
  t.price,
  t.max_per_order,
  t.is_promotional,
  true
FROM (
  VALUES
    ('ON0857', '339', 'PASSAPORTE DE NATAL 4 PARQUES', 'PASSAPORTE DA DIVERSÃO 4 PARQUES - NATAL', 59.90, 25, true),
    ('ON0858', '339', 'PASSAPORTE DE NATAL 4 PARQUES', 'PASSAPORTE DA DIVERSÃO 4 PARQUES - PÚBLICO NÃO ELEGÍVEL À CAMPANHA', 169.90, 25, false),
    ('ON0859', '342', 'PASSAPORTE DE NATAL 5 PARQUES', 'PASSAPORTE DA DIVERSÃO 5 PARQUES - NATAL', 69.90, 25, true),
    ('ON0860', '342', 'PASSAPORTE DE NATAL 5 PARQUES', 'PASSAPORTE DA DIVERSÃO 5 PARQUES - PÚBLICO NÃO ELEGÍVEL À CAMPANHA', 199.90, 25, false),
    ('ON0861', '343', 'INGRESSO NATAL OCEANIC AQUARIUM', 'INGRESSO OCEANIC AQUARIUM - NATAL (COMPRE 1 GANHE +2)', 69.90, 25, true),
    ('ON0802', '343', 'INGRESSO NATAL OCEANIC AQUARIUM', 'INGRESSO OCEANIC AQUARIUM - PÚBLICO NÃO ELEGÍVEL À CAMPANHA', 99.90, 25, false)
) AS t(ticket_code, attraction_code, attraction_name, name, price, max_per_order, is_promotional)
JOIN public.attractions a ON a.code = t.attraction_code
ON CONFLICT (ticket_code) DO UPDATE SET
  attraction_id = EXCLUDED.attraction_id,
  attraction_name = EXCLUDED.attraction_name,
  name = EXCLUDED.name,
  price = EXCLUDED.price,
  max_per_order = EXCLUDED.max_per_order,
  is_promotional = EXCLUDED.is_promotional,
  active = EXCLUDED.active;

-- Cupom de exemplo (desativado por padrão; mude active = true no painel do Supabase se quiser habilitar)
INSERT INTO public.coupons (
  code,
  discount_type,
  discount_value,
  min_order_value,
  max_uses,
  active
) VALUES (
  'NATAL10',
  'percentage',
  10.00,
  50.00,
  500,
  false
)
ON CONFLICT (code) DO NOTHING;
