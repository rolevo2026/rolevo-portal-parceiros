# Guia de utilização

## Equipa ROLEVO (admin Shopify → Apps → Portal de parceiros)

**Parceiros.** Parceiros → Novo parceiro. O **código** segue o formato dos kits (`PT-DCT`, `PT-ROL`…) e é o valor do metacampo `rolevo.partner_id` dos utilizadores desse ponto. Não muda depois de criado. Preencha o **email operacional**: é para lá que seguem os pedidos para entrega. O stock próprio ROLEVO (`PT-ROL`, `ES-ROL`) é um parceiro com "Stock próprio ROLEVO" ativo.

**Acesso de uma pessoa do parceiro.** Cliente Shopify com metacampo `rolevo.partner_id` = código do parceiro + associação em Parceiros → parceiro → Associar cliente. A coluna Metacampo deve dizer "Coincide". Revogar ou suspender tem efeito imediato.

**Kits.** Kits → Importar: o ficheiro do índice de QR codes (`indice.csv` ou `indice-url.csv`). O kit fica no parceiro do prefixo, que tem de existir. Reimportar não altera nada.

**Redireções dos QR.** Kits → Redireções → Gerar CSV → Shopify: Loja online → Navegação → Redireções de URL → Importar. Repetir quando importar novos kits.

**Produtos.** Produtos → variante Shopify → modelo de kit. Só estas linhas geram pedidos de entrega.

**Pedidos.** Ao processar (fulfilled) uma encomenda de aluguer no Shopify, o BO cria o pedido "Para entrega" no parceiro escolhido pelo cliente e avisa-o por email e no portal. Sem parceiro identificado (até à Fase 3) ou sem stock, o pedido fica em **Exceções**: escolher o parceiro e atribuir. Também é possível criar um pedido manualmente e cancelar pedidos ainda não entregues (o kit volta a disponível).

**Kits indisponíveis.** Depois de reparado: Kits → Reparado (com motivo). Abater: Abater (com motivo).

## Parceiros (site rolevo.eu → /apps/parceiros, com sessão iniciada)

1. **Resumo:** pedidos para entrega, kits por estado e alertas.
2. **Entregar:** Pedidos para entrega → encomenda → confirme o número da encomenda com o cliente → **Ler QR** do kit (caixa ou rodas) → Confirmar entrega. Pode entregar outro kit disponível do mesmo modelo: o sistema troca automaticamente.
3. **Receber devolução:** Devoluções e inspeção → Ler QR → Registar devolução. Só aceita kits entregues por este ponto. O kit fica a aguardar inspeção (não fica disponível).
4. **Inspecionar:** Aprovar (fica disponível) ou Reprovar com motivo (fica indisponível até a ROLEVO o reparar).
5. **Histórico:** últimos movimentos do ponto.

Use sempre o botão **Ler QR** do portal: a câmara normal do telemóvel abre a página pública do kit, não o portal. Em caso de erro, indique à ROLEVO a referência mostrada.
