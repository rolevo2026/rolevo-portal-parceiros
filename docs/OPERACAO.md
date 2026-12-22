# Operação: alojamento, backups, logs, retenção

## Alojamento (nada contratado)

Requisitos: serviço web HTTPS (Node ≥ 22.12), PostgreSQL gerido com backups automáticos e restauro pontual, região na UE e gestor de segredos. Worker persistente a partir da Fase 2 (expiração de cativações, notificações, reconciliação).

| Opção | Notas |
|---|---|
| Render (Frankfurt) | Web service + background worker + Postgres gerido no mesmo painel |
| Fly.io (Frankfurt/Amesterdão) | Máquinas web e worker; Postgres gerido ou externo |

**Custos:** a confirmar nos preços atuais de cada fornecedor no momento da contratação. Não estão estimados aqui.

## Deploy

1. Variáveis do `.env.example` no gestor de segredos do fornecedor. `NODE_ENV=production`, `LOG_LEVEL=info`.
2. Build: `npm ci && npx prisma generate && npm run build`.
3. Arranque: `npm run setup && npm start`. O `setup` corre `prisma migrate deploy`.
4. `SHOPIFY_APP_URL` = URL do serviço. Depois, `shopify app deploy` para publicar a configuração (proxy, scopes, webhooks).
5. Verificar no admin Shopify o proxy efetivo e testar com os 2 clientes de teste.

`shopify app deploy` **não aloja** o servidor: apenas publica a configuração na Shopify.

## Ambientes

Local, staging e produção separados: BD, segredos e app no Dev Dashboard distintos (uma app de staging numa loja de desenvolvimento). Nunca correr seeds em produção. O script recusa sem `ALLOW_DEV_SEED=1` e com `NODE_ENV=production`.

## Backups

- Backups automáticos diários do Postgres gerido, com restauro pontual se disponível.
- **Teste de restauro** trimestral para uma BD temporária, com `npm test`/verificações de contagem. Registar data e resultado.
- As migrações são reprodutíveis: `prisma migrate deploy` numa BD vazia reconstrói o esquema.

## Logs

JSON por linha, com `correlationId`. As respostas de erro do portal mostram `Ref.: <id>` para suporte. As chaves com nome sensível (token, email, phone, address, name…) são removidas.

## Retenção e privacidade (a validar por responsável)

| Dado | Proposta |
|---|---|
| Sessões Shopify | Apagadas na desinstalação (webhook) |
| `PartnerUser.customerGid` | Enquanto a associação existir; anonimizar 24 meses após a revogação |
| `AuditLog` | 5 anos (append-only); anonimização por registo compensatório, se exigido |
| Dados de clientes finais | Não guardados na Fase 1 |

A conformidade legal (RGPD) não está declarada; estas são propostas para validação.

## Healthcheck

A implementar no alojamento: um `GET /` simples. Não expor versões, variáveis nem o estado detalhado da BD.
