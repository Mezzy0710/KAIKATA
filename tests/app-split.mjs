// Guards for the app.mjs split (docs/app-split-plan.md, backlog S1.2):
//  - the `__testing` surface of app.mjs is unchanged (same 22 members);
//  - app.mjs and the modules the split created stay under 800 lines;
//  - app.mjs still wires the window hooks and the `ui.render` bus.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { __testing } from "../src/app.mjs";
import { ui } from "../src/app-context.mjs?v=20261225y2";

const expectedKeys = ["advancedDetailsTemplate", "buildBuyingPlanText", "buildDefaultDesiredQuantities", "buildInitialAssignment", "buildOfferGroups", "buildResultWarnings", "desiredCardsTableTemplate", "droppedSellersTemplate", "getTotalCopies", "groupSelectedOffersBySeller", "isBetterScore", "makeVariantKey", "normalizeOfferKey", "normalizeReferenceKey", "optimizationSummaryTemplate", "optimizeCart", "recommendationOfferRowTemplate", "resultSummaryTemplate", "scoreSelection", "sellerPlanTemplate", "state", "warningBannerTemplate"].sort();
assert.deepEqual(Object.keys(__testing).sort(), expectedKeys, "__testing members must stay as before the split");
for (const [key, value] of Object.entries(__testing)) {
  assert.ok(value !== undefined && value !== null, `__testing.${key} must be defined`);
}

const srcDir = new URL("../src/", import.meta.url);
const OUT_OF_SCOPE = new Set(["parser.mjs"]); // 1,312 lines; a parser split is a separate step
for (const file of (await readdir(srcDir)).filter((f) => f.endsWith(".mjs") && !OUT_OF_SCOPE.has(f))) {
  const lines = (await readFile(new URL(file, srcDir), "utf8")).split("\n").length;
  assert.ok(lines < 800, `src/${file} has ${lines} lines (limit 800)`);
}

const appSource = await readFile(new URL("app.mjs", srcDir), "utf8");
for (const hook of ["__cartforgeParse", "__cartforgeBuildConfirmedPlan", "__cartforgeSendConfirmedPlan"]) {
  assert.match(appSource, new RegExp(`window\\.${hook} =`), `app.mjs must still assign window.${hook}`);
}
assert.equal(typeof ui.render, "function", "app.mjs must set ui.render");

console.log("✓ app-split: __testing surface, module sizes, window hooks, ui.render");
