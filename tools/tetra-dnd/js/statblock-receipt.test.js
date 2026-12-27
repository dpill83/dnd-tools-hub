const R = require("./statblock-receipt.js");
const assert = (c, m) => { if (!c) { console.error("FAIL", m); process.exit(1); } console.log("ok", m); };

assert(R.parseHp("367 (21d20 + 147)") === 367, "reads max HP before the dice");
assert(R.parseHp("1,200") === 1200, "reads HP with a thousands separator");
assert(R.parseHp("special") === 0, "HP without a number");

let p = R.planHpBoxes(7, 0);
assert(p.step === 1 && p.count === 7 && p.last === 1 && p.bloodied === 3, "small creature gets one box per HP");
p = R.planHpBoxes(367, 0);
assert(p.step === 10 && p.count === 37 && p.last === 7, "large creature gets grouped boxes and a remainder");
p = R.planHpBoxes(30, 5);
assert(p.count === 6 && p.last === 5, "chosen HP per box, exact fit");
for (let hp = 1; hp < 20000; hp += 7) {
    p = R.planHpBoxes(hp, 0);
    if (p.count > R.MAX_HP_BOXES || p.step * (p.count - 1) + p.last !== hp) assert(false, "boxes add up for " + hp);
}
assert(true, "automatic boxes always add up to max HP");
assert(R.planHpBoxes(5000, 1).count <= 500, "tiny step on a huge creature is limited");
assert(R.planHpBoxes(0, 0) === null, "no HP, no boxes");

let s = R.normalizeSettings(null);
assert(s.page === 72 && s.margin === 1 && s.dpi === 203 && s.hpBoxes, "defaults suit an 80 mm roll");
s = R.normalizeSettings({ paper: "58-48", page: 999 });
assert(s.page === 48, "a preset fixes its own width");
s = R.normalizeSettings({ paper: "custom", page: "76", margin: "2.5" });
assert(s.page === 76 && s.margin === 2.5, "custom widths are kept");
s = R.normalizeSettings({ paper: "custom", page: "abc", margin: 99, text: "huge", dpi: "x" });
assert(s.page === 72 && s.margin === 10 && s.text === "normal" && s.dpi === 203, "bad values fall back");
assert(R.normalizeSettings({ paper: "constructor" }).paper === "80-72", "unknown paper falls back");
assert(R.pageCss("exact", 72, 210) === "@page { size: 72mm 210mm; margin: 0; }", "exact page rule");
assert(R.pageCss("printer", 72, 210) === "@page { size: auto; margin: 0; }", "driver form sets the page by default");
assert(R.normalizeSettings({ length: "x" }).length === "printer", "unknown page length falls back");

const w = 40, h = 40, px = new Uint8ClampedArray(w * h * 4);
for (let i = 0; i < w * h; i++) { px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = (i % w) * 255 / (w - 1); px[i * 4 + 3] = 90; }
R.ditherPixels(px, w, h);
let mono = true, left = 0, right = 0;
for (let i = 0; i < w * h; i++) {
    const v = px[i * 4];
    if ((v !== 0 && v !== 255) || px[i * 4 + 1] !== v || px[i * 4 + 2] !== v || px[i * 4 + 3] !== 255) mono = false;
    if (v === 0) (i % w < w / 2) ? left++ : right++;
}
assert(mono, "dithered pixels are pure black or white and opaque");
assert(left > right * 3, "dithering keeps dark areas dark");
