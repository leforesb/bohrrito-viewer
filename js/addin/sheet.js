export const GLOSSARY = Object.freeze({
  "ρ": "electron density",
  "∇²ρ": "Laplacian of the density; < 0: charge concentration",
  "λ₁": "Hessian eigenvalue", "λ₂": "Hessian eigenvalue", "λ₃": "Hessian eigenvalue",
  "ε": "ellipticity λ₁/λ₂ − 1: 0 for a cylindrical bond, larger with π character",
  "η": "|λ₁|/λ₃",
  "G": "Lagrangian kinetic energy density",
  "K": "Hamiltonian kinetic energy density",
  "V": "potential energy density",
  "H": "total energy density G + V",
  "|V|/G": "< 1 closed shell · 1–2 intermediate · > 2 shared",
  "H/ρ": "bond degree parameter",
  "ELF": "electron localisation function",
  "LOL": "localised orbital locator",
  "ρα − ρβ": "spin density",
  "|∇ρ|": "residual gradient",
});

export function sheetOf(scene, cpIndex) {
  const list = scene?.topology?.sheets;
  if (!Array.isArray(list) || cpIndex == null) return null;
  return list.find((s) => s && s.cp === cpIndex) ?? null;
}

export function sheetHeading(sheet) {
  if (!sheet) return "";
  return [sheet.title, sheet.subtitle].filter((t) => typeof t === "string" && t).join(" · ");
}

export function createSheet(parent, { onClose = null } = {}) {
  const doc = parent.ownerDocument;
  const el = (tag, cls, text) => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const card = el("aside", "bv-sheet");
  card.hidden = true;
  card.setAttribute("aria-label", "Critical point values");
  const head = el("div", "bv-sheet-head");
  const badge = el("span", "bv-badge");
  const title = el("span", "bv-sheet-title");
  const weak = el("span", "bv-tag", "weak");
  const close = el("button", "bv-icon", "×");
  close.type = "button";
  close.title = "Close (Esc)";
  close.setAttribute("aria-label", "Close");
  head.append(badge, title, weak, close);
  const body = el("div", "bv-sheet-body");
  card.append(head, body);
  parent.append(card);
  close.addEventListener("click", () => { api.hide(); onClose?.(); });

  const api = {
    element: card,
    get visible() { return !card.hidden; },
    show(sheet) {
      if (!sheet) { api.hide(); return; }
      badge.textContent = sheet.badge || "";
      badge.dataset.kind = String(sheet.badge || "").toLowerCase();
      title.textContent = sheetHeading(sheet);
      weak.hidden = !sheet.weak;
      body.replaceChildren();
      for (const g of sheet.groups || []) {
        const sec = el("section", "bv-group");
        if (g.title) sec.append(el("h3", null, g.title));
        if (g.note) sec.append(el("p", "bv-note", g.note));
        const table = el("table");
        for (const row of g.rows || []) {
          const tr = el("tr");
          const th = el("th", null, row[0] ?? "");
          const tip = Object.hasOwn(GLOSSARY, row[0]) ? GLOSSARY[row[0]] : null;
          if (tip) { th.title = tip; th.className = "bv-term"; }
          tr.append(th, el("td", "bv-value", row[1] ?? ""), el("td", "bv-unit", row[2] ?? ""));
          table.append(tr);
        }
        sec.append(table);
        body.append(sec);
      }
      card.hidden = false;
      body.scrollTop = 0;
    },
    hide() { card.hidden = true; },
  };
  return api;
}
