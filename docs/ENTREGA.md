# Escolha da entrega no carrinho: DPD ou parceiro ROLEVO

## Porquê assim
No plano Basic, uma app própria (custom app) **não pode** alterar o checkout: as Shopify Functions
(esconder/renomear tarifas) e os blocos do checkout nos passos de informação/envio/pagamento são
exclusivos do Shopify Plus. Por isso a escolha é feita **no carrinho** e o checkout fica coerente
através de **variantes + perfis de envio** (funcionalidade nativa, todos os planos):

| Variante do kit (opção "Entrega") | Perfil de envio | O checkout mostra |
|---|---|---|
| Envio DPD | Geral (com a app da DPD) | Só as tarifas DPD (casa / DPD Pickup) |
| Levantamento em parceiro ROLEVO | "Parceiros ROLEVO" | Só "Levantamento no parceiro ROLEVO escolhido" (0 €) |

O bloco **ROLEVO — Entrega** (extensão de tema da app) no carrinho:
1. pergunta "Envio DPD" ou "Levantar num parceiro ROLEVO";
2. no parceiro, procura por código postal os pontos ativos (`/apps/parceiros/pontos.json`; só
   dados públicos; pontos sem kits disponíveis aparecem desativados);
3. troca a variante dos kits no carrinho e grava na encomenda `rolevo_entrega` (dpd|parceiro),
   `rolevo_parceiro` (código) e `rolevo_parceiro_nome`;
4. impede o checkout enquanto a escolha não estiver completa.

O Backoffice: encomenda processada com `rolevo_entrega=dpd` → ignorada; com parceiro → pedido
"Para entrega" nesse parceiro, com o nome do cliente; sem parceiro → "Por atribuir".

## Configuração na loja (por esta ordem, numa cópia do tema)
1. **Produto do kit** → Adicionar opção `Entrega` com os valores `Envio DPD` e
   `Levantamento em parceiro ROLEVO` (mesmo preço). Confirmar SKUs/inventário e a Moloni.
2. **Definições → Envio e entrega → Perfil personalizado** "Parceiros ROLEVO": adicionar só as
   variantes "Levantamento em parceiro ROLEVO"; zona Portugal (e Espanha, se aplicável); tarifa
   "Levantamento no parceiro ROLEVO escolhido", 0 €. As variantes DPD ficam no perfil geral.
3. **Backoffice → Produtos**: mapear só a(s) variante(s) "Levantamento em parceiro ROLEVO".
4. **Backoffice → Parceiros**: marcar "Ponto de levantamento visível no carrinho".
5. **Loja online → Temas → Duplicar** o tema atual → Personalizar → página Carrinho →
   Adicionar bloco **ROLEVO — Entrega**. Testar na pré-visualização; só depois publicar.

## Limitações conhecidas
- Gaveta de carrinho (cart drawer): o bloco está na página do carrinho; se o tema permitir ir
  diretamente da gaveta para o checkout, desativar essa opção ou apontar o botão para /cart.
- O checkout pede sempre morada (é uma tarifa de envio, não um "levantamento" nativo Shopify,
  que no Basic está limitado às localizações da loja).
- "Comprar agora" (botões de pagamento acelerado na página do produto) salta o carrinho: desativar
  esses botões no produto do kit.
