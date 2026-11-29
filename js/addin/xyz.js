export const SYMBOLS = Object.freeze(("X H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr " +
  "Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re " +
  "Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl " +
  "Mc Lv Ts Og").split(" "));

export function xyzText(structure, { comment = "" } = {}) {
  const st = structure || {};
  const Z = st.Z || [], pos = st.pos || [];
  const n = Math.min(Number.isInteger(st.n) ? st.n : Z.length, Z.length, Math.floor(pos.length / 3));
  const f = (v) => { const s = Number(v).toFixed(6); return (s.startsWith("-") ? s : ` ${s}`).padStart(13); };
  const lines = [String(n), String(comment ?? "").replace(/[\r\n]+/g, " ").trim()];
  for (let i = 0; i < n; i++) {
    const s = SYMBOLS[Z[i]] && Z[i] > 0 ? SYMBOLS[Z[i]] : "X";
    lines.push(`${s.padEnd(2)}  ${f(pos[3 * i])}  ${f(pos[3 * i + 1])}  ${f(pos[3 * i + 2])}`);
  }
  return lines.join("\n") + "\n";
}
