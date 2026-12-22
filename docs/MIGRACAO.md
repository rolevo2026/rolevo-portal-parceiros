# Plano de migração e rollback

Objetivo: passar a fonte oficial do stock por parceiro para o BO **sem** alterar dados Shopify sem aprovação.

| # | Passo | Quem | Altera a Shopify? |
|---|---|---|---|
| 1 | Ler as localizações de teste, o stock nativo e os metacampos `rolevo.partner_location_id` atuais. Requer `read_locations`/`read_inventory` temporários ou exportação manual no admin. | ROLEVO / app | Não |
| 2 | Produzir uma tabela de correspondência: localização → código de parceiro; cliente → parceiro; unidades físicas → séries. Rever. | ROLEVO | Não |
| 3 | Criar os parceiros e as associações no BO (admin da app) | ROLEVO | Não |
| 4 | Criar a definição `rolevo.partner_id` (texto, Storefront/Customer Account NONE) e preencher nos clientes. Manter `rolevo.partner_location_id` até validar. | ROLEVO (manual) | Sim (aprovado) |
| 5 | Validar o acesso isolado dos 2 clientes de teste no site real | ROLEVO | Não |
| 6 | Registar as séries reais (Fase 2) e reconciliar a contagem física com o inventário nativo | ROLEVO | Não |
| 7 | Decidir a mudança da fonte oficial. Só depois, e com aprovação, ajustar o stock Shopify para o modelo agregado (Fase 3). | ROLEVO | Sim (aprovado) |

**Não fazer automaticamente:** apagar ou desativar localizações, ajustar quantidades, transferir stock, apagar o metacampo antigo.

**Rollback:**
- Fase 1: remover o acesso desinstalando a app ou suspendendo os parceiros. Os metacampos novos podem ficar, porque não afetam a loja.
- BD: restauro do backup anterior à migração; as migrações são aditivas.
- Shopify: enquanto os passos 4 e 7 não ocorrerem, nada a reverter.

**Disponibilidade duplicada:** enquanto as localizações de teste tiverem stock nativo e houver stock no BO, o mesmo kit pode contar duas vezes. A mudança do passo 7 deve zerar ou desativar o stock nativo dessas localizações na mesma janela, com aprovação.
