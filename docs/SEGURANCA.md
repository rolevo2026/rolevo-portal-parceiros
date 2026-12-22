# Modelo de autorização e ameaças (Fase 1)

## Identidades

| Quem | Autenticação | Autorização |
|---|---|---|
| Parceiro | Conta de cliente Shopify. O pedido chega pelo App Proxy, com assinatura HMAC verificada pela biblioteca oficial. | `PartnerUser` ativo + `Partner` ativo + metacampo `rolevo.partner_id` igual ao código do parceiro, **lido na Shopify em cada pedido** |
| Equipa ROLEVO | Sessão do admin Shopify (session token verificado pela biblioteca oficial) | `AdminGrant` ativo para o `sub` (ID de staff) do token. É concedido só no servidor (`scripts/grant-admin.ts`). |
| Sistema | Webhooks com HMAC verificado pela biblioteca oficial | Só `app/uninstalled` e `app/scopes_update` |

Uma conta de cliente nunca obtém administração. Não há promoção por email, parâmetro ou interface.

## Sequência por pedido do portal

1. `authenticate.public.appProxy`. A biblioteca (v4.0.7) rejeita: assinatura inválida, timestamp fora de ±90 s, parâmetros reservados duplicados ou ambíguos, `shop` inválido e `logged_in_customer_id` não numérico.
2. Sessão offline existente e loja igual a `ALLOWED_SHOP_DOMAIN`; caso contrário 401/403.
3. `logged_in_customer_id` não vazio e numérico; caso contrário 401/400.
4. Loja registada e não desinstalada na BD.
5. Metacampo lido via Admin GraphQL. Erro de rede, HTTP ou GraphQL → **503, sem fallback**. Ausente ou inválido → 403.
6. Associação ativa (loja + cliente), código igual ao metacampo, parceiro ativo; caso contrário 403.
7. Todas as consultas filtram por `shopId` + `partnerId` deste contexto. Nada vindo do browser serve de autorização.

## Ameaças e mitigação

| Ameaça | Mitigação | Teste |
|---|---|---|
| Pedido forjado ou alterado | HMAC da biblioteca oficial | assinatura inválida, segredo errado |
| Replay de URL assinado | Janela de 90 s da biblioteca. Portal só de leitura na Fase 1. | timestamp antigo |
| Visitante ou cliente comum | Exige cliente + associação + metacampo | visitante; cliente sem associação |
| Parceiro A acede a dados de B | Contexto só do servidor; filtros por parceiro; IDs do browser ignorados | IDs/serial de B por URL e parâmetros |
| Enumeração | Mensagens genéricas; 404 só depois de autenticar; sem contagens de outros | catch-all |
| Revogação lenta | Sem cache: suspensão, revogação ou mudança do metacampo têm efeito no pedido seguinte | 3 testes |
| Falha da Shopify ou da BD | 503 genérico, nunca acesso | 3 modos de falha |
| **Injeção Liquid/HTML** (a resposta do proxy é interpretada como Liquid) | `liquid-safe.ts` escapa HTML e `{ } %` em todos os valores dinâmicos | nome com `{{ }}`/`{% %}`; pesquisa maliciosa |
| Mutação por GET ou CSRF | Fase 1 sem mutações no portal; POST → 405. Admin: mutações só com session token válido (cabeçalho, não cookie). | POST 405 |
| Mistura de lojas | `shopId` em todas as tabelas; FK composta `PartnerUser`; trigger `Kit`→`Partner` | 2 testes de BD |
| Alteração da auditoria | Triggers bloqueiam UPDATE/DELETE/TRUNCATE em `AuditLog` | 1 teste |
| Série fictícia tratada como real | CHECK `isTest ⇔ serial LIKE 'TEST-%'` | 1 teste |
| Fuga em logs | Logs JSON com remoção de chaves sensíveis; sem IDs de cliente. `LOG_LEVEL=debug` proibido em produção, porque a biblioteca regista os parâmetros do proxy. | revisão |
| Segredos no frontend | Código de servidor em módulos `.server`; bundle de cliente verificado | varrimento da build |

## Notas

- **A assinatura cobre a query string**, não o corpo. As mutações do portal (Fase 2) precisam de validação do corpo, chave de idempotência, verificação de origem e rate limiting.
- O App Proxy remove cookies. Não há sessão própria; cada pedido é reautenticado.
- Há relatos de `logged_in_customer_id` vazio com as novas contas de cliente. Nesse caso o sistema nega o acesso. Tem de ser validado com as contas reais.
- **Rate limiting:** ainda não implementado. Aplicar no alojamento (proxy ou WAF) ou numa tabela própria na Fase 2. Pendente.

## Fase 2 — operações

| Ameaça | Mitigação | Teste |
|---|---|---|
| CSRF: site terceiro submete formulário para `/apps/parceiros/...` com os cookies do parceiro | Token HMAC por (loja, utilizador, ação, janela de 2 h) em cada formulário; segredo derivado (`PORTAL_FORM_SECRET` ou do segredo da app) | 4 variantes recusadas |
| Duplo clique / refresh / retry | Chave de idempotência por formulário (UUID, única na BD); POST → 303 | mesma chave e chave nova |
| Duas reservas para a mesma unidade | `FOR UPDATE SKIP LOCKED` + colunas únicas de ligação ativa + CHECK | 5 concorrentes → 1 |
| Parceiro opera pedido/kit de outro | Pedido e kit filtrados por parceiro do contexto; erros genéricos | IDs e tokens do outro parceiro |
| Devolução registada noutro ponto | Kit só recebido pelo parceiro responsável (canal de entrega) | recusado |
| Kit disponível sem inspeção | Transições explícitas; `HANDED_OVER` só passa a `RETURNED_PENDING_INSPECTION` | confirmado |
| Webhook forjado / duplicado / fora de ordem | Assinatura pela biblioteca oficial; receção por `webhookId`; pedido por chave de linha/unidade; estado lido na Shopify | duplicado, reentregue, concorrente |
| Dados pessoais no BO | Payload do webhook não é guardado; pedido guarda nº de encomenda e IDs; email do parceiro lido no envio | revisão |
| Leitor de QR abre URL malicioso | O portal não segue o URL: extrai só o padrão `PP-CCC-NNNNN` | unitário |
| Script de terceiros no portal | jsQR servido pela própria app (sem CDN), versão fixa no lockfile | revisão |
| Movimentos alterados | `StockMovement` e `PartnerOperation` append-only (triggers) | UPDATE/DELETE recusados |

Pendente: rate limiting das ações do portal (alojamento/WAF).
