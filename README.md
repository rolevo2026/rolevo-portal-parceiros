# ROLEVO — Portal de parceiros (Fases 1–2)

Aplicação Shopify (modelo oficial React Router, TypeScript) com base de dados PostgreSQL própria. Gere parceiros, kits serializados e o acesso dos parceiros a um portal privado no site (`rolevo.eu/apps/parceiros`).

**Estado:** Fase 1 validada na loja de desenvolvimento `rolevo-teste`; Fase 2 implementada e testada (88 testes), por validar na loja de teste. Sem alojamento nem app de produção. Ver [docs/RELATORIO-FASE1.md](docs/RELATORIO-FASE1.md) e [docs/RELATORIO-FASE2.md](docs/RELATORIO-FASE2.md).

## O que a Fase 1 faz

| Área | Funcionalidade |
|---|---|
| Portal do parceiro (App Proxy) | Login com a conta de cliente Shopify. Mostra o resumo dos kits do próprio ponto por estado e uma lista de kits com pesquisa. **Só leitura.** |
| Administração (admin Shopify) | Stock da rede por parceiro e estado. Criar, suspender e reativar parceiros. Associar e revogar clientes. Verificar o metacampo `rolevo.partner_id`. Consultar auditoria. Lista global de kits. |
| Base de dados | Parceiros, associações, administradores, mapeamento de produto, kits e auditoria append-only. |
| Fase 2 | Pedidos "Para entrega" a partir de encomendas processadas (webhook) ou manuais, notificações (email + portal), entrega com leitura de QR, devolução no canal de entrega, inspeção, histórico; importação de kits e redireções dos QR. |
| Fora das Fases 1–2 | Mapa público e escolha do parceiro no carrinho (Fase 3), escrita de inventário Shopify, checkout. DPD, Moloni e checkout ficam inalterados. |

## Decisões assumidas (alteráveis)

1. `rolevo.partner_id` = **código do parceiro** (ex.: `PT-TESTE-01`). Na Fase 1 é preenchido à mão no admin Shopify, por isso a app não precisa de `write_customers`.
2. **A série do kit é global e imutável** (ex.: `00001`). O ID visível (ex.: `PT-ROL-00001`) fica como `label`; o lote e as revisões dos componentes ficam no kit.
3. **Distribuição personalizada** (uma loja): o código usa `AppDistribution.SingleMerchant`. A seleção no Dev Dashboard é permanente e cabe ao proprietário.
4. **Alojamento:** nenhum contratado. Desenvolvimento local; propostas em [docs/OPERACAO.md](docs/OPERACAO.md).

## Requisitos

- Node.js ≥ 22.12 (testado com 22.23). Shopify CLI recente.
- PostgreSQL 15+ (local via `docker-compose.dev.yml`).
- Acesso ao Dev Dashboard da organização onde a app será criada.

## Instalação local

```bash
npm ci
cp .env.example .env          # preencher; nunca commitar
docker compose -f docker-compose.dev.yml up -d
npx prisma migrate deploy     # aplica prisma/migrations
npx prisma generate
npm run db:check-drift        # requer SHADOW_DATABASE_URL (BD vazia); deve terminar sem diferenças
npm test                      # 88 testes; arranca um PostgreSQL próprio, sem usar a BD de .env
```

Ligação à Shopify (passos do proprietário):

1. `shopify app config link`: cria ou associa a app no Dev Dashboard e preenche `client_id` no `shopify.app.toml`.
2. No Dev Dashboard, **escolha o modo de distribuição** (personalizada, para a loja ROLEVO). É uma escolha permanente.
3. `shopify app dev`: túnel local, instalação na loja e criação da sessão offline. O hook `afterAuth` regista a loja na BD.
4. Conceder o primeiro acesso de administração (no servidor; não existe na interface):
   ```bash
   npm run admin:grant -- <loja>.myshopify.com <staffUserId> "Nome de quem concede"
   ```
   O `staffUserId` aparece no ecrã "Sem autorização" da app quando o utilizador ainda não tem acesso.
5. Seeds de teste (só desenvolvimento): definir `ALLOW_DEV_SEED=1`, `DEV_SHOP_DOMAIN` e os GID de teste no `.env`, e correr `npm run seed:dev`. É idempotente.
6. No admin Shopify, em cada cliente de teste: metacampo `rolevo.partner_id` = `PT-TESTE-01` ou `PT-TESTE-02`. A definição do metacampo (texto simples, acesso Storefront/Customer Account NONE) tem de ser criada primeiro.
7. Confirmar no admin (Definições → Apps → app → App proxy) o prefixo e o subpath efetivos. Depois abrir `https://<domínio>/apps/parceiros` com cada cliente.

## Deploy

`shopify app deploy` publica **apenas a configuração Shopify** (scopes, proxy, webhooks). O servidor tem de ser alojado à parte: serviço HTTPS, `npm run setup && npm start`, variáveis de ambiente do `.env.example` e `LOG_LEVEL=info`. Detalhes, backups e worker em [docs/OPERACAO.md](docs/OPERACAO.md).

## Estrutura

```
app/lib/partner-auth.server.ts   autenticação/autorização do portal (fail-closed)
app/lib/admin.server.ts          autorização admin e operações auditadas
app/lib/liquid-safe.ts           escape de HTML + Liquid nas respostas do proxy
app/portal/                      páginas e camada HTTP do portal
app/routes/proxy.parceiros.*     rotas do App Proxy (GET apenas)
app/routes/app.*                 administração embebida
prisma/                          esquema e migrações versionadas
scripts/                         seed de desenvolvimento e concessão de admin
tests/                           unitários e integração (PostgreSQL real)
docs/                            scopes, segurança, migração, operação, limitações, relatório
```

## Documentação

- [docs/SCOPES.md](docs/SCOPES.md): matriz de permissões por fase
- [docs/SEGURANCA.md](docs/SEGURANCA.md): modelo de autorização e ameaças
- [docs/MIGRACAO.md](docs/MIGRACAO.md): plano de migração e rollback
- [docs/OPERACAO.md](docs/OPERACAO.md): alojamento, backups, logs, retenção
- [docs/GUIA.md](docs/GUIA.md): guia para a ROLEVO e para os parceiros
- [docs/LIMITACOES.md](docs/LIMITACOES.md): limitações e decisões pendentes
- [docs/RELATORIO-FASE1.md](docs/RELATORIO-FASE1.md) e [docs/RELATORIO-FASE2.md](docs/RELATORIO-FASE2.md): o que foi executado e testado
