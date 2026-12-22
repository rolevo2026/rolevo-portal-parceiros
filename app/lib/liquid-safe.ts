// As respostas do App Proxy são interpretadas como Liquid pela Shopify. Qualquer valor
// dinâmico com "{{" ou "{%" seria executado. Este helper escapa HTML e neutraliza as
// chavetas, que deixam de poder formar delimitadores Liquid.
const MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
  "{": "&#123;",
  "}": "&#125;",
  "%": "&#37;",
};

export function safe(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).replace(/[&<>"'{}%]/g, (c) => MAP[c]);
}

/** Template literal tag: interpola apenas valores escapados. Use raw() para HTML confiável. */
export class RawHtml {
  constructor(readonly html: string) {}
}
export const raw = (html: string) => new RawHtml(html);

export function html(strings: TemplateStringsArray, ...values: unknown[]): RawHtml {
  let out = strings[0];
  values.forEach((v, i) => {
    if (v instanceof RawHtml) out += v.html;
    else if (Array.isArray(v)) out += v.map((x) => (x instanceof RawHtml ? x.html : safe(x))).join("");
    else out += safe(v);
    out += strings[i + 1];
  });
  return new RawHtml(out);
}
