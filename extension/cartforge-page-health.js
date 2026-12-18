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

  globalThis.CartforgePageHealth = { CHANGED_PREFIX, checkCartHealth, countCartAnchors };
})();
