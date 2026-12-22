# Matriz de permissões (scopes) por fase

Princípio: pedir só o que a fase usa e retirar o que deixar de ser usado. Cada adição exige aprovação da ROLEVO.

| Scope | Fase | Uso | Estado |
|---|---|---|---|
| `read_customers` | 1 | Ler o metacampo `rolevo.partner_id` do cliente autenticado (portal) e verificar a coerência no admin. Não lê nome, email nem morada. | **Pedido** |
| `write_app_proxy` | 1 | Exigido pela Shopify para qualquer app com `[app_proxy]` (erro confirmado no `shopify app dev` de 18/12/2026). | **Pedido** |
| `read_locations`, `read_inventory` | Migração | Diagnóstico só de leitura das localizações de teste e do stock nativo, antes da mudança de fonte oficial. | Não pedido |
| `write_customers` | 2+ (opcional) | A app escrever o metacampo ao associar parceiros. Alternativa: manter o preenchimento manual. | Não pedido |
| `read_orders` | 2 | Webhook `fulfillments/create`: ler o nome e o atributo `rolevo_parceiro` da encomenda. Não lê nome, email, telefone ou morada do cliente. O objeto Encomenda é dado protegido: confirmar o acesso no Dev Dashboard. | **Pedido** |
| `read_fulfillments` | 2 | Exigido pela Shopify para subscrever o webhook `fulfillments/create` (erro confirmado no `shopify app dev` de 21/12/2026). Só leitura. | **Pedido** |
| `write_inventory` | 3 | Escrever o stock agregado da rede numa localização. | Não pedido; requer decisão |
| `read_products` | 3 | Só se for necessário validar o mapeamento produto/variante via API. | Não pedido |
| Escrita em encomendas/fulfillment | — | Fora do MVP. Só para operações aprovadas explicitamente. | Não pedido |

## Dados protegidos de cliente

O acesso a `Customer` na Admin API está sujeito aos requisitos de dados protegidos de cliente da Shopify. A app lê apenas o `id` e um metacampo. Confirmar no Dev Dashboard, na instalação, que nível de acesso é exigido e declará-lo sem pedir campos (nome, email, telefone, morada).
