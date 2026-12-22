export function NoAccess({ staffUserId, correlationId }: { staffUserId: string | null; correlationId: string }) {
  return (
    <s-page heading="Sem autorização">
      <s-section>
        <s-paragraph>
          A sua conta de staff não tem acesso à administração de parceiros ROLEVO. O acesso é concedido no
          servidor por um responsável técnico.
        </s-paragraph>
        <s-paragraph>ID de staff: {staffUserId ?? "indisponível"} · Ref.: {correlationId}</s-paragraph>
      </s-section>
    </s-page>
  );
}

export const tableStyle: React.CSSProperties = { width: "100%", borderCollapse: "collapse" };
export const cell: React.CSSProperties = { textAlign: "left", padding: "6px 8px", borderBottom: "1px solid #e3e3e3" };
