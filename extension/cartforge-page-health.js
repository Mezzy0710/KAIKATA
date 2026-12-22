// Page health for the cart page (backlog S7.1): the extractor counts its anchors and this
// pure check decides whether the page still looks the way the parser expects. If not, the
// extension reports "Cardmarket page changed" instead of returning partial data.
//
// Classic script (content script, tests via vm): exposes globalThis.CartforgePageHealth.
(() => {
  const CHANGED_PREFIX = "Cardmarket page changed";

  // counts (all numbers):
  //   sellerSections       section[id^="seller"] blocks
  //   articleRows          distinct [data-article-id] values on the page
  //   rowsInSections       distinct article ids inside a seller section
  //   sectionsWithRows     seller sections holding at least one article row
  function checkCartHealth(counts) {
    const c = {
      sellerSections: Number(counts?.sellerSections) || 0,
      articleRows: Number(counts?.articleRows) || 0,
      rowsInSections: Number(counts?.rowsInSections) || 0,
      sectionsWithRows: Number(counts?.sectionsWithRows) || 0
    };
    // Nothing of either kind: an empty cart (or not the cart). Not evidence of a change.
    if (c.sellerSections === 0 && c.articleRows === 0) {
      return { ok: true, empty: true, counts: c };
    }
    const problems = [];
    if (c.sellerSections === 0) problems.push("article rows found but no seller sections (section[id^=\"seller\"])");
    if (c.articleRows === 0) problems.push("seller sections found but no article rows (data-article-id)");
    if (c.sellerSections > 0 && c.articleRows > 0) {
      if (c.sectionsWithRows < c.sellerSections) {
        problems.push(`${c.sellerSections - c.sectionsWithRows} of ${c.sellerSections} seller sections have no article rows`);
      }
      if (c.rowsInSections < c.articleRows) {
        problems.push(`${c.articleRows - c.rowsInSections} of ${c.articleRows} article rows are outside any seller section`);
      }
    }
    if (problems.length) {
      return {
        ok: false,
        empty: false,
        counts: c,
        reason: problems.join("; "),
        message: `${CHANGED_PREFIX}: ${problems.join("; ")}. Nothing was read; please report this page.`
      };
    }
    return { ok: true, empty: false, counts: c };
  }

  // Reads the counts from a document-like root (querySelectorAll only).
  function countCartAnchors(root) {
    const sections = [...root.querySelectorAll('section[id^="seller"]')];
    const allIds = new Set();
    for (const row of root.querySelectorAll("[data-article-id]")) allIds.add(row.getAttribute("data-article-id"));
    const idsInSections = new Set();
    let sectionsWithRows = 0;
    for (const section of sections) {
      let any = false;
      for (const row of section.querySelectorAll("[data-article-id]")) {
        idsInSections.add(row.getAttribute("data-article-id"));
        any = true;
      }
      if (any) sectionsWithRows += 1;
    }
    return {
      sellerSections: sections.length,
      articleRows: allIds.size,
      rowsInSections: idsInSections.size,
      sectionsWithRows
    };
  }

  // Cardmarket's language ids, as in the language filter of its seller pages. An id that is not
  // listed stays unknown.
  const LANGUAGES = {
    1: "English", 2: "French", 3: "German", 4: "Spanish", 5: "Italian", 6: "Simplified Chinese",
    7: "Japanese", 8: "Portuguese", 9: "Russian", 11: "Traditional Chinese"
  };
  const EXTRAS = new Set(["foil", "signed", "altered", "first edition", "reverse holo", "playset"]);

  // Language, foil, signed and altered of one cart row. Only what the page says is returned.
  //   languageId   data-language of the row
  //   extras       labels in the row's extras cell; null when the row has no such cell
  // "Not foil" is only known when every label could be read: a page in another language may
  // word "Signed" differently.
  function readRowDetails({ languageId, extras } = {}) {
    const details = {};
    const language = LANGUAGES[String(languageId ?? "").trim()];
    if (language) details.language = language;
    if (!Array.isArray(extras)) return details;
    const labels = [...new Set(extras.map((label) => String(label || "").trim()).filter(Boolean))];
    const allKnown = labels.every((label) => EXTRAS.has(label.toLowerCase()));
    for (const field of ["foil", "signed", "altered"]) {
      if (labels.some((label) => label.toLowerCase() === field)) details[field] = true;
      else if (allKnown) details[field] = false;
    }
    if (labels.length) details.extras = labels;
    return details;
  }

  globalThis.CartforgePageHealth = { CHANGED_PREFIX, checkCartHealth, countCartAnchors, readRowDetails };
})();
