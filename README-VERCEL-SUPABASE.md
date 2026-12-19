# Oceanic Aquarium - Deploy Vercel + Nexora Pay (+ Supabase Opcional)

## 1. Configurar Gateway Pix Nexora Pay na Vercel (Sem precisar de Banco!)
1. Crie sua chave de API na Nexora Pay em: `https://www.nexorapay.me/platform.html#integracoes` (escopos `payments:write` e `payments:read`).
2. No painel da **Vercel** (**Settings → Environment Variables**), adicione:
   - `NEXORA_API_KEY` = sua chave `nx_live_...` (ou `nx_test_...` para testes Sandbox)
   - *(Opcional)* `NEXORA_WEBHOOK_SECRET` = segredo `nxwhsec_...` do webhook
3. Faça **Redeploy** na Vercel e pronto: a página `/pagamento-pix.html` já vai gerar QR Code e Pix Copia e Cola reais via `POST https://www.nexorapay.me/api/v1/pix` e consultar confirmação em tempo real via `GET https://www.nexorapay.me/api/v1/payments/{id}`!

### URL do Webhook na Nexora Pay (Opcional)
- Em `https://www.nexorapay.me/platform.html#webhooks`, cadastre:
  `https://ingresso-oceanicquarium.vercel.app/api/webhook-nexora`
- Marque os eventos `payment.succeeded`, `payment.failed`, `payment.canceled` e `payment.refunded`.

---

## 2. Banco de Dados Supabase (Opcional)
Se quiser salvar o histórico de pedidos, logs de webhook e gerenciar cupons de desconto:
1. Abra o **SQL Editor** do Supabase, cole `supabase/schema.sql` e clique em **Run**.
2. Adicione na Vercel: `SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY`.
