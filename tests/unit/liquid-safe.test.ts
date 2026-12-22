import { describe, expect, it } from "vitest";
import { html, raw, safe } from "../../app/lib/liquid-safe";

describe("liquid-safe", () => {
  it("neutraliza delimitadores Liquid e HTML", () => {
    const out = safe(`{{ shop.metafields.secret }}{% render 'x' %}<script>"'&`);
    expect(out).not.toMatch(/[{}<>%"']/);
    expect(out).toContain("&#123;&#123;");
  });
  it("html`` escapa valores e preserva raw()", () => {
    const r = html`<p>${"{{x}}"}</p>${raw("<b>ok</b>")}${["<i>", raw("<u>")]}`;
    expect(r.html).toBe("<p>&#123;&#123;x&#125;&#125;</p><b>ok</b>&lt;i&gt;<u>");
  });
  it("null/undefined viram string vazia", () => {
    expect(safe(null) + safe(undefined)).toBe("");
  });
});
