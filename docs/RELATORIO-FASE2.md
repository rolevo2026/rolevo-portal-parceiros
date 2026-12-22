# Relatório da Fase 2 — operações (21/12/2026)

## Decisões do proprietário aplicadas

| Tema | Decisão |
|---|---|
| Notificações | Email (remetente info@rolevo.eu) + alerta no portal |
| Gatilho | Encomenda processada (fulfilled) no Shopify → pedido "Para entrega" no parceiro |
| Parceiro da encomenda | Escolhido no mapa (Fase 3 grava o atributo `rolevo_parceiro`); até lá → fila de exceções, a ROLEVO atribui |
| Prazos e alertas de devolução | Geridos no Shopify; o BO mostra a data prevista quando existir |
| Canal de devolução | Igual ao de entrega: entregue por parceiro → volta ao parceiro; enviado pela ROLEVO → volta à ROLEVO |
| Stock ROLEVO | Tratado como ponto (`PT-ROL`, `ES-ROL`), operado pela equipa ROLEVO no mesmo portal |
| Identificação | `PP-CCC-NNNNN`, imutável; NNNNN único na rede; QR da caixa e das rodas com URLs diferentes, ambos com o ID |

## Implementado

- **Modelo de dados** (migrações 3 e 4): `Reservation`, `ReservationKit`, `PartnerOperation`, `StockMovement` (append-only), `Notification` (outbox), `WebhookReceipt`; série real com formato e número verificados pela BD; email operacional e flag "stock ROLEVO" no parceiro.
- **Garantias na BD:** um kit nunca tem duas ligações ativas (colunas únicas só preenchidas quando ativas + CHECK); reserva e kit sempre da mesma loja (triggers); pedido pronto/entregue tem sempre parceiro.
- **Transições de kit** explícitas: `AVAILABLE → RESERVED → HANDED_OVER → RETURNED_PENDING_INSPECTION → AVAILABLE | UNAVAILABLE`; devolução nunca repõe disponibilidade sem inspeção.
- **Operações transacionais e idempotentes:** criar pedido (cativa kit com `FOR UPDATE SKIP LOCKED`), atribuir exceção, cancelar (liberta kit), entrega (com troca de kit no ato), devolução (só no canal de entrega), inspeção (NOK exige motivo), reparação e abate.
- **Portal do parceiro:** resumo com alertas, pedidos para entrega, entrega com leitura de QR (câmara, jsQR empacotado, sem CDN), devoluções e inspeção, histórico de movimentos. Formulários com CSRF por ação/utilizador e chave de idempotência; POST → redirect 303.
- **Administração:** pedidos (exceções, atribuição, cancelamento, criação manual, falhas de email/webhook), importação de kits a partir do `indice.csv`, CSV de redireções dos QR para importar no Shopify, reparação/abate, produtos (variante → modelo), edição de parceiro.
- **Webhook `fulfillments/create`:** assinatura pela biblioteca oficial, receção idempotente, leitura do nome e do atributo da encomenda via Admin API, um pedido por unidade de kit, sem guardar o payload.
- **Emails:** fila com reenvio (1, 5, 15, 60, 240 min), `EMAIL_DRIVER=log` em desenvolvimento, SMTP em produção.

## Executado e verificado (ambiente de construção)

| Verificação | Resultado |
|---|---|
| `tsc --noEmit` | Sem erros |
| Build de produção | OK; bundle do cliente sem segredos, Prisma ou SMTP |
| Migrações 1–4 numa BD vazia | OK |
| Testes automáticos | **88/88** (6 ficheiros) |

Testes da Fase 2 (PostgreSQL real; assinatura do proxy pela biblioteca oficial):

| Teste obrigatório | Resultado |
|---|---|
| Duas reservas concorrentes para a última unidade | 5 em paralelo para 1 kit → 1 cativa, 4 em exceção |
| Webhook duplicado / reentregue / 4 em simultâneo | Um só pedido |
| Refresh, duplo clique, retry | Uma só entrega (mesma chave e chave nova) |
| Devolução não repõe disponibilidade antes de inspeção | Confirmado (o kit não volta a ser cativado) |
| Devolução noutro canal | Recusada |
| Cliente 01 com IDs/tokens do parceiro 02 (URL, POST, lista) | Negado, sem fuga |
| CSRF (sem token, outro pedido, outro utilizador, outro segredo) | Nada executado |
| Falha da Shopify no webhook | Recebido = FAILED, nenhum pedido criado, nova tentativa possível |
| Email: falha, backoff, reenvio, parceiro sem email | Comportamento esperado |
| Movimentos e operações append-only | UPDATE/DELETE recusados pela BD |
| Correção encontrada pelos testes | CHECK com NULL deixava passar ligação ativa incompleta → corrigido (`IS NOT DISTINCT FROM`) |

## NÃO executado (depende da loja de teste / configuração)

- Migrações 3–4 e `db:check-drift` na base Neon (correm ao reiniciar `shopify app dev`).
- Aprovação de `read_orders` e do webhook na loja de teste; dados protegidos para o objeto Encomenda.
- Leitura de QR pela câmara num telemóvel real (iOS e Android).
- Envio real de email (falta SMTP de info@rolevo.eu: fornecedor e registos DNS SPF/DKIM).
- Importação das redireções na loja e comportamento do URL público do QR.
- Encomenda real processada a gerar o pedido (webhook ponta a ponta).
