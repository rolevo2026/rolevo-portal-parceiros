# Relatório da Fase 1 — o que foi executado e testado

Data: 18/12/2026. Ambiente de construção: Linux, Node 22.23.5, PostgreSQL embebido (pacote npm `embedded-postgres`).

## Implementado

- Base: modelo oficial `Shopify/shopify-app-template-react-router` (commit de 17/12/2026), `@shopify/shopify-app-react-router` 4.0.7, API Admin 2026-10, React Router 7.18.2, Prisma 6.19.3 com o driver `pg` (sem binário nativo).
- Esquema PostgreSQL e 2 migrações versionadas (base + regras de integridade: CHECK, triggers append-only e coerência entre lojas).
- Portal do parceiro por App Proxy: resumo e kits, só leitura, fail-closed, respostas Liquid escapadas e sem cache.
- Administração embebida: stock da rede, parceiros, associações, verificação do metacampo, auditoria e lista de kits.
- Autorização admin própria (`AdminGrant`), concedida só por script de servidor.
- Seeds de desenvolvimento idempotentes (`PT-TESTE-01/02`, `TEST-P01-001…003`, `TEST-P02-001…003`).
- Webhook de desinstalação: apaga as sessões e marca a loja.
- `.env.example`, documentação (scopes, segurança, migração, operação, guia, limitações).

## Executado e verificado

| Verificação | Resultado |
|---|---|
| `tsc --noEmit` (strict) | Sem erros |
| `react-router build` (produção) | OK |
| Migrações aplicadas a PostgreSQL real, numa BD vazia | OK |
| Testes automáticos (`npm test`) | **43/43 a passar** (3 ficheiros) |
| Varrimento do bundle do cliente (segredos, Prisma, emails de teste) | Nenhuma ocorrência |
| Varrimento do repositório (emails e GID de clientes de teste, IDs de localização) | Nenhuma ocorrência |

Nos testes de acesso, a assinatura é validada pela **biblioteca oficial real**, com pedidos assinados por HMAC. A base de dados é PostgreSQL real. Só a resposta da Admin API (metacampo) é simulada.

Cobertura dos testes obrigatórios da especificação (Fase 1):

| Teste obrigatório | Coberto por |
|---|---|
| Visitante sem login | `visitante sem login: 401` |
| Assinatura inválida, loja errada, sem associação, parceiro suspenso | 4 testes de assinatura + loja errada + sem associação + suspensão |
| Cliente 01 tenta IDs do parceiro 02 (URL, parâmetros) | pesquisa da série de P02; parâmetros forjados |
| Alteração do metacampo ou suspensão revoga o acesso | metacampo para outro parceiro; suspensão; revogação |
| Indisponibilidade da Shopify sem fallback | 3 modos de falha → 503 |
| Sem dados pessoais de um parceiro nos resultados do outro | testes de isolamento (portal e consultas) |
| Nenhum segredo no bundle, nas respostas públicas ou nos logs | varrimento da build; logger com remoção de chaves sensíveis |
| Migrações reprodutíveis | aplicadas de raiz em cada execução dos testes |
| Testes de reservas, concorrência, webhooks, checkout | Fases 2–4 (não aplicável) |

## NÃO executado (depende de configuração externa)

- Criação da app no Dev Dashboard, `config link`, seleção da distribuição e instalação na loja.
- App Proxy ativo em `rolevo.eu/apps/parceiros` (prefixo e subpath efetivos por confirmar).
- Login real dos 2 clientes de teste e leitura real do metacampo. **Em particular, o comportamento de `logged_in_customer_id` com as contas de cliente da loja não foi verificado.**
- Interface admin dentro do admin Shopify (renderização App Bridge/Polaris não foi vista).
- `prisma migrate diff` (verificação de drift): o schema engine do Prisma estava bloqueado na rede do ambiente de construção. **Correr `npm run db:check-drift` antes do primeiro deploy.**
- Deploy de servidor, backups e teste de restauro.
- DPD, Moloni e checkout: não tocados.

## Próximos passos para fechar a Fase 1

1. `npm run db:check-drift` sem diferenças.
2. Instalação na loja e definição do metacampo `rolevo.partner_id`.
3. Teste manual com os 2 clientes: cada um vê só o seu parceiro; revogar e suspender e confirmar a negação.
4. Só depois: Fase 2.

## Adenda — validação na loja de teste (18–21/12/2026)

Executado na loja de desenvolvimento `rolevo-teste` com a app de teste e base Neon (Frankfurt):

- `npm run db:check-drift`: **sem diferenças** (migrações escritas à mão coincidem com o esquema).
- Visitante sem login: recusado. Cliente sem metacampo/associação: recusado (`NO_PARTNER_METAFIELD`, `NO_ASSOCIATION`).
- Cliente 1 → só Parceiro Teste 01; cliente 2 → só Parceiro Teste 02.
- Problemas encontrados e corrigidos: `write_app_proxy` obrigatório; `shopify.web.toml` em falta; URL provisório `shopify.dev` recusado; app sem acesso a dados protegidos de clientes (pedido no Dev Dashboard); ID de staff ≠ ID em Definições → Utilizadores.
- Pendente: testes de revogação (metacampo alterado, suspensão) na loja real.
