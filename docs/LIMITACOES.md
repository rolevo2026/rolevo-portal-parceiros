# Limitações e decisões pendentes

## Limitações confirmadas

1. **Plano Basic: máximo de 10 localizações ativas.** Os parceiros não são localizações Shopify. O stock por parceiro vive no BO; a Shopify recebe só o total da rede (Fase 3).
2. **Sem validação no servidor no checkout Basic com app personalizada.** As Shopify Functions em apps personalizadas exigem Plus. Não é possível impedir, no checkout, a compra para um parceiro sem stock. Mitigação prevista: cativação antes do checkout, stock agregado e fila de exceções. Eliminação total só com Plus ou com uma app pública com Function.
3. **Sem seletor de ponto no checkout Basic.** A escolha é feita no mapa ou no carrinho, antes do checkout.
4. **`logged_in_customer_id` pode vir vazio** com as novas contas de cliente (relatos públicos). O portal nega o acesso nesse caso. Testar com as contas reais; alternativa: login próprio por link de email.
5. **Migrações escritas à mão.** O schema engine do Prisma não estava acessível no ambiente de construção. Correr `npm run db:check-drift` antes do primeiro deploy.
6. **Rate limiting** não implementado. As ações do portal são autenticadas, protegidas por CSRF e idempotentes, mas o limite de pedidos fica para o alojamento (proxy/WAF).
8. **Envio de email em processo:** o envio corre no processo web (intervalo de 60 s). Seguro com várias instâncias; um worker dedicado é recomendado em produção.
9. **Leitor de QR:** precisa de HTTPS e de autorização da câmara; não testado em telemóveis reais.
10. **Plano Basic e dados protegidos:** um relato da comunidade indica que apps criadas a partir de conta de comerciante exigem o plano Grow para dados protegidos. A confirmar na app de produção antes de abrir aos parceiros.
7. **Interface admin funcional, não polida:** usa componentes web Polaris e tabelas simples.

## Decisões pendentes (proprietário)

| # | Decisão | Fase |
|---|---|---|
| 1 | Seleção da distribuição personalizada no Dev Dashboard | Instalação |
| 2 | Fornecedor de alojamento e região | Antes do deploy |
| 4 | Fornecedor SMTP para info@rolevo.eu e acesso ao DNS (SPF/DKIM) | Fase 2 (antes de produção) |
| 5 | URL do QR das rodas (caminho com o ID) e destino publicitário | Fase 2 |
| 6 | Campo da data prevista de devolução no Shopify (se o BO a deve mostrar) | Fase 2 |
| 8 | Stock agregado no Shopify (`write_inventory`) e desativação das localizações de teste | Fase 3 |
| 9 | Método de entrega no checkout para levantamento (sem alterar DPD) | Fase 3 |
| 10 | Política para pagamento tardio ou cativação expirada | Fase 3/4 |

## Dependências (auditoria de 21/12/2026, `npm audit --omit=dev`)

- React Router atualizado para 7.18.8 (corrige negação de serviço, prototype pollution, open redirect e XSS em versões < 7.18.5).
- Restam 7 avisos em produção, sem exploração por pedidos externos:
  - `prisma` / `@prisma/config` / `effect` / `deepmerge-ts` (5): usados pelo CLI do Prisma (migrações), não no tratamento de pedidos. Correção exige Prisma 7 (versão maior) — planear e testar à parte.
  - `minimatch` via `@react-router/fs-routes` (2): usado na build para descobrir rotas; sem correção publicada.
- 27 avisos adicionais apenas em ferramentas de desenvolvimento. Não usar `npm audit fix --force` (faz atualizações maiores sem teste).

