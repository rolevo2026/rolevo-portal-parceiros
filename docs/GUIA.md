# Guia de utilização

## Equipa ROLEVO (admin Shopify → Apps → Portal de parceiros)

**Parceiros.** Parceiros → Novo parceiro. O **código** segue o formato dos kits (`PT-DCT`, `PT-ROL`…) e é o valor do metacampo `rolevo.partner_id` dos utilizadores desse ponto. Não muda depois de criado. Preencha o **email operacional**: é para lá que seguem os pedidos para entrega. O stock próprio ROLEVO (`PT-ROL`, `ES-ROL`) é um parceiro com "Stock próprio ROLEVO" ativo.

**Acesso de uma pessoa do parceiro.** Cliente Shopify com metacampo `rolevo.partner_id` = código do parceiro + associação em Parceiros → parceiro → Associar cliente. A coluna Metacampo deve dizer "Coincide". Revogar ou suspender tem efeito imediato.

**Kits.** Kits → Importar: o ficheiro do índice de QR codes (`indice.csv` ou `indice-url.csv`). O kit fica no parceiro do prefixo, que tem de existir. Reimportar não altera nada.

**Redireções dos QR.** Kits → Redireções → Gerar CSV → Shopify: Loja online → Navegação → Redireções de URL → Importar. Repetir quando importar novos kits.

**Produtos.** Produtos → variante Shopify → modelo de kit. Só estas linhas geram pedidos de entrega.

**Pedidos.** Ao processar (fulfilled) uma encomenda de aluguer no Shopify, o BO cria o pedido "Para entrega" no parceiro escolhido pelo cliente (atributo `rolevo_parceiro` da encomenda), guarda o nome do cliente e avisa o parceiro por email e no portal. Enquanto a escolha do parceiro no checkout não existir, os pedidos ficam em **Por atribuir**: a ROLEVO escolhe o parceiro e atribui. Um pedido "Para entrega" pode ser **mudado de parceiro** (o kit cativo volta a disponível no parceiro anterior, que é avisado). Também é possível criar um pedido manualmente (com o nome do cliente) e cancelar pedidos ainda não entregues.

**Kits indisponíveis.** Depois de reparado: Kits → Reparado (com motivo). Abater: Abater (com motivo).

## Parceiros (site rolevo.eu → /apps/parceiros, com sessão iniciada)

Cada parceiro só vê os pedidos e kits do seu ponto.

1. **Pedidos para entrega** (página inicial): encomendas com levantamento neste ponto, com o **nome do cliente**.
2. **Entregar:** abrir a encomenda → confirmar que a pessoa é o cliente indicado e que refere o número da encomenda → **Confirmar entrega**. Se entregar outro kit do mesmo modelo, abrir "Vai entregar outro kit?" e ler o QR desse kit.
3. **Devoluções**, em 3 passos:
   - **Recebido:** na lista "Com clientes", botão Recebido na encomenda (ou ler o QR do kit). Só aceita kits entregues por este ponto.
   - **Iniciar validação:** quando for verificar o kit.
   - **Tudo OK — repor em stock** (fica disponível) ou **Não conforme** com motivo (fica indisponível até a ROLEVO reparar ou abater).
4. **Kits em stock:** kits do ponto e respetivo estado.
5. **Histórico:** últimos movimentos do ponto.

Use sempre o botão **Ler QR** do portal: a câmara normal do telemóvel abre a página pública do kit, não o portal. Em caso de erro, indique à ROLEVO a referência mostrada.
