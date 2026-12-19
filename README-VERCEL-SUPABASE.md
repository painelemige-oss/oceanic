# Oceanic Aquarium - Deploy Vercel + Supabase

## 1. Configurar o Banco no Supabase
1. Acesse seu projeto no **Supabase** e abra o menu **SQL Editor**.
2. Copie todo o conteúdo de `supabase/schema.sql` (ou `oceanic-aquarium-supabase.sql` na Área de Trabalho), cole no editor e clique em **Run**.
3. Para alterar sua **Chave Pix**, nome do recebedor ou cidade, edite a linha `default` na tabela `store_settings` pelo **Table Editor** do Supabase (ou defina nas variáveis de ambiente da Vercel).

## 2. Hospedar na Vercel
1. Suba esta pasta `oceanic-aquarium` para um repositório GitHub (ou rode `npx vercel` dentro da pasta).
2. No painel da Vercel (**Settings → Environment Variables**), adicione:
   - `SUPABASE_URL` = URL do seu projeto Supabase (`https://xxxx.supabase.co`)
   - `SUPABASE_ANON_KEY` = chave `anon` `public` do Supabase
   - `SUPABASE_SERVICE_ROLE_KEY` = chave `service_role` do Supabase
   - *(Opcional)* `PIX_KEY`, `PIX_MERCHANT_NAME`, `PIX_MERCHANT_CITY`, `PIX_WEBHOOK_SECRET`
3. Clique em **Deploy**.

## 3. Endpoints Serverless Incluídos (`api/`)
- `POST /api/orders`: Grava o pedido e os ingressos nas tabelas `orders` e `order_items` do Supabase e gera o Pix Copia e Cola EMVCo.
- `GET /api/orders?id=<uuid>`: Verifica o status do pagamento quando o cliente clica em **VERIFICAR PAGAMENTO**.
- `POST /api/coupons`: Valida cupons cadastrados na tabela `coupons` do Supabase.
- `POST /api/webhook-pix`: Recebe confirmação de gateway externo (`{ "txid": "...", "status": "paid" }`) e aprova o pedido automaticamente.
