const NUMPAD = { NumpadAdd: "NumAdd", NumpadSubtract: "NumSub", NumpadMultiply: "NumMul", NumpadDivide: "NumDiv",
  NumpadDecimal: "NumDecimal", NumpadEnter: "NumEnter" };

export function eventShortcut(e) {
  let key = e.key;
  if (e.code && e.code.startsWith("Numpad")) {
    key = NUMPAD[e.code] || (/^Numpad\d$/.test(e.code) ? "Num" + e.code.slice(6) : key);
  }
  if (key === " ") key = "Space";
  else if (key.length === 1) key = key.toUpperCase();
  else if (key === "Esc") key = "Escape";
  if (["Control", "Shift", "Alt", "Meta"].includes(key)) return "";
  const mods = [];
  if (e.ctrlKey || e.metaKey) mods.push("Ctrl");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  return [...mods, key].join("+");
}
