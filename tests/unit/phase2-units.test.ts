import { describe, expect, it } from "vitest";
import { csrfToken, verifyCsrf } from "../../app/lib/csrf.server";
import { parseKitRef } from "../../app/lib/kit-id";
import { buildRedirectsCsv } from "../../app/lib/kit-import.server";
import { canTransition, KIT_TRANSITIONS } from "../../app/lib/kit-state";

describe("parseKitRef — extrai o ID de qualquer QR", () => {
  it.each([
    ["PT-ROL-00001", "PT-ROL-00001"],
    ["pt-rol-00001", "PT-ROL-00001"],
    ["https://www.rolevo.eu/kit/PT-ROL-00001", "PT-ROL-00001"],
    ["https://www.rolevo.eu/r/ES-SPZ-00006?utm_source=roda", "ES-SPZ-00006"],
    ["https%3A%2F%2Fwww.rolevo.eu%2Fkit%2FPT-DCT-00004", "PT-DCT-00004"],
    ["  PT-DCT-00008  ", "PT-DCT-00008"],
    ["TEST-P01-001", "TEST-P01-001"],
  ])("%s -> %s", (input, serial) => {
    expect(parseKitRef(input)?.serial).toBe(serial);
  });
  it("número e origem", () => {
    expect(parseKitRef("https://www.rolevo.eu/kit/PT-ROL-00007")).toEqual({ serial: "PT-ROL-00007", serialNumber: 7, originCode: "PT-ROL" });
  });
  it.each(["", "abc", "PT-ROL-0001", "PT-ROL-000012", "PT-RO-00001", "PT-ROL-00000", "https://evil.example/?x=1", null, 42, "x".repeat(301)])(
    "rejeita %s",
    (input) => expect(parseKitRef(input as never)).toBeNull(),
  );
});

describe("transições do kit", () => {
  it("devolução nunca passa diretamente a disponível", () => {
    expect(canTransition("HANDED_OVER", "AVAILABLE")).toBe(false);
    expect(canTransition("HANDED_OVER", "RETURNED_PENDING_INSPECTION")).toBe(false);
    expect(canTransition("HANDED_OVER", "RETURN_RECEIVED")).toBe(true);
    expect(canTransition("RETURN_RECEIVED", "AVAILABLE")).toBe(false);
    expect(canTransition("RETURN_RECEIVED", "RETURNED_PENDING_INSPECTION")).toBe(true);
    expect(canTransition("RETURNED_PENDING_INSPECTION", "AVAILABLE")).toBe(true);
  });
  it("abatido é final; entregue não pode ser abatido nem cativado", () => {
    expect(KIT_TRANSITIONS.RETIRED).toEqual([]);
    expect(canTransition("HANDED_OVER", "RETIRED")).toBe(false);
    expect(canTransition("HANDED_OVER", "RESERVED")).toBe(false);
  });
});

describe("CSRF dos formulários do portal", () => {
  const s = { shopId: "shop", partnerUserId: "pu1", action: "entrega:r1" };
  it("aceita o token da mesma ação/utilizador na janela atual e na anterior", () => {
    const now = Date.now();
    expect(verifyCsrf("k", s, csrfToken("k", s, now), now)).toBe(true);
    expect(verifyCsrf("k", s, csrfToken("k", s, now - 2 * 3600_000), now)).toBe(true);
  });
  it("rejeita outra ação, outro utilizador, outro segredo, token expirado ou ausente", () => {
    const t = csrfToken("k", s);
    expect(verifyCsrf("k", { ...s, action: "entrega:r2" }, t)).toBe(false);
    expect(verifyCsrf("k", { ...s, partnerUserId: "pu2" }, t)).toBe(false);
    expect(verifyCsrf("outro", s, t)).toBe(false);
    expect(verifyCsrf("k", s, csrfToken("k", s, Date.now() - 5 * 3600_000))).toBe(false);
    expect(verifyCsrf("k", s, null)).toBe(false);
  });
});

describe("CSV de redireções", () => {
  it("uma linha por kit e por tipo de QR, com o ID no URL de origem e no destino", () => {
    const csv = buildRedirectsCsv(["PT-ROL-00001"], [
      { fromPrefix: "/kit/", target: "/pages/como-montar" },
      { fromPrefix: "r", target: "/?utm=roda" },
      { fromPrefix: "", target: "/" },
    ]);
    expect(csv).toBe(
      "Redirect from,Redirect to\n/kit/PT-ROL-00001,/pages/como-montar?kit=PT-ROL-00001\n/r/PT-ROL-00001,/?utm=roda&kit=PT-ROL-00001\n",
    );
  });
});
