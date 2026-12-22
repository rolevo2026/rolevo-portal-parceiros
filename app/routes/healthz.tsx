// Verificação de saúde para o alojamento (Render). Não expõe versões, variáveis nem dados.
export const loader = async () =>
  new Response("ok", { headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });
