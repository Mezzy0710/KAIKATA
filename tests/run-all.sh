#!/bin/bash

# Cardmarket Cart Optimizer - Automated Test Runner
# Runs all tests and provides a summary report

set -e

TESTS_DIR="$(dirname "$0")"
PROJECT_ROOT="$(cd "$TESTS_DIR/.." && pwd)"
cd "$PROJECT_ROOT"

# Colors for output
GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Test tracking
PASSED=0
FAILED=0
SKIPPED=0
TOTAL=0
RUN_PERF=0
RUN_BROWSER=0
for arg in "$@"; do
  if [ "$arg" = "--perf" ] || [ "$arg" = "-p" ]; then RUN_PERF=1; fi
  if [ "$arg" = "--browser" ]; then RUN_BROWSER=1; fi
done

# Test files to run
TEST_FILES=(
  "tests/app-split.mjs"
  "tests/panel-price-facts.mjs"
  "tests/cheaper-cards.mjs"
  "tests/candidate-impact.mjs"
  "tests/same-cards.mjs"
  "tests/page-refused.mjs"
  "tests/cost-baselines.mjs"
  "tests/demand-model.mjs"
  "tests/optimizer-exhaustive.mjs"
  "tests/exact-plan.mjs"
  "tests/exact-plan-wizard.mjs"
  "tests/fewer-wrong-plans.mjs"
  "tests/cheaper-than-planned.mjs"
  "tests/wizard-price-rise.mjs"
  "tests/real-parcels.mjs"
  "tests/panel-plan-exact.mjs"
  "tests/candidates.mjs"
  "tests/correctness-optimizer.mjs"
  "tests/optimizer-dynamic-basket-costs.mjs"
  "tests/correctness-parser.mjs"
  "tests/correctness-shipping.mjs"
  "tests/default-quantity.mjs"
  "tests/extension-manifest.mjs"
  "tests/extension-row-matching.mjs"
  "tests/extension-seller-location.mjs"
  "tests/find-offer.mjs"
  "tests/watch-check.mjs"
  "tests/german-offer.mjs"
  "tests/language-offer.mjs"
  "tests/panel-watch-check.mjs"
  "tests/host.mjs"
  "tests/import-versions.mjs"
  "tests/importer.mjs"
  "tests/integration-input-paths.mjs"
  "tests/listing-capacity.mjs"
  "tests/optimizer-seller-moves.mjs"
  "tests/page-fixtures-2026-12.mjs"
  "tests/parser-mobile-country-aliases.mjs"
  "tests/parser-mobile-inference.mjs"
  "tests/parser-mobile-overview-seller-names.mjs"
  "tests/parser-seller-name-mapping.mjs"
  "tests/package-extension.mjs"
  "tests/panel-card-picture.mjs"
  "tests/price-statistics.mjs"
  "tests/panel-price-model.mjs"
  "tests/panel-price-guide.mjs"
  "tests/deck-list.mjs"
  "tests/decks.mjs"
  "tests/panel-price-wants.mjs"
  "tests/price-jumps.mjs"
  "tests/price-play.mjs"
  "tests/why-price.mjs"
  "tests/card-roles.mjs"
  "tests/card-facts.mjs"
  "tests/cart-page-quiet.mjs"
  "tests/cart-press.mjs"
  "tests/cart-press-run.mjs"
  "tests/page-health.mjs"
  "tests/page-captures.mjs"
  "tests/offer-demand-adapter.mjs"
  "tests/page-capture-content.mjs"
  "tests/page-type.mjs"
  "tests/english-only.mjs"
  "tests/plan-choices.mjs"
  "tests/optimizer-refine.mjs"
  "tests/plan-progress.mjs"
  "tests/panel-plan-add-check.mjs"
  "tests/panel-step-apply.mjs"
  "tests/plan-hold.mjs"
  "tests/plan-hold-choices.mjs"
  "tests/seller-page-address.mjs"
  "tests/panel-plan-choices.mjs"
  "tests/panel-plan-swaps.mjs"
  "tests/panel-plan-reload.mjs"
  "tests/panel-plan-figures.mjs"
  "tests/panel-plan-exact-figures.mjs"
  "tests/panel-plan-buy.mjs"
  "tests/panel-steps.mjs"
  "tests/panel-step-views.mjs"
  "tests/panel-step-stock.mjs"
  "tests/panel-plan-search.mjs"
  "tests/panel-step-cards.mjs"
  "tests/card-pages.mjs"
  "tests/dear-cards.mjs"
  "tests/panel-theme.mjs"
  "tests/panel-home.mjs"
  "tests/panel-a11y.mjs"
  "tests/shock-emails.mjs"
  "tests/panel-captures.mjs"
  "tests/panel-host.mjs"
  "tests/parser-smoke.mjs"
  "tests/price-guide.mjs"
  "tests/price-guide-loader.mjs"
  "tests/guide-store.mjs"
  "tests/price-files.mjs"
  "tests/price-history.mjs"
  "tests/upcoming-printings.mjs"
  "tests/card-check.mjs"
  "tests/real-cart.mjs"
  "tests/real-cart-2026-12.mjs"
  "tests/seller-additions.mjs"
  "tests/seller-stock-sync-plan.mjs"
  "tests/shipping-calibration.mjs"
  "tests/shipping-costs.mjs"
  "tests/shipping-weight.mjs"
  "tests/store.mjs"
  "tests/stock-capture.mjs"
  "tests/stock-after-merge.mjs"
  "tests/stock-listings.mjs"
  "tests/stock-rules.mjs"
  "tests/audit-open-findings.mjs"
  "tests/stock-estimate-labels.mjs"
  "tests/stock-property.mjs"
  "tests/stock-check-marks.mjs"
  "tests/stock-sync.mjs"
  "tests/wants-flow.mjs"
  "tests/wants-parser.mjs"
  "tests/wantslist-parser.mjs"
  "tests/wizard-list-match.mjs"
  "tests/top-sellers.mjs"
  "tests/wizard-results.mjs"
  "tests/wizard-results-market.mjs"
  "tests/wizard-results-evidence.mjs"
  "tests/stock-proof.mjs"
  "tests/wizard-results-random.mjs"
  "tests/wizard-parser.mjs"
  "tests/wizard-import-regressions.mjs"
  "tests/wizard-stock-match.mjs"
  "tests/trustee-fee.mjs"
  "tests/capture-2026-12-23.mjs"
  "tests/missing-wizard-cards.mjs"
  "tests/missing-cards.mjs"
  "tests/watchlist-printings.mjs"
  "tests/watchlist.mjs"
  "tests/watchlist-alerts.mjs"
  "tests/watchlist-offers.mjs"
  "tests/watchlist-opportunities.mjs"
  "tests/watchlist-ui.mjs"
  "tests/watchlist-targets.mjs"
)

# Performance test (optional, can be slow)
PERF_TEST="tests/performance-large-scale.mjs"

run_with_timeout() {
  local timeout_seconds="$1"
  shift

  if command -v timeout >/dev/null 2>&1; then
    timeout "$timeout_seconds" "$@"
    return $?
  fi

  if command -v gtimeout >/dev/null 2>&1; then
    gtimeout "$timeout_seconds" "$@"
    return $?
  fi

  perl -e 'alarm shift @ARGV; exec @ARGV' "$timeout_seconds" "$@"
}

echo "╔════════════════════════════════════════════════════════════════╗"
echo "║     Cardmarket Cart Optimizer - Test Suite                     ║"
echo "╚════════════════════════════════════════════════════════════════╝"
echo ""

# Run core tests
echo "📋 Running core tests..."
echo "────────────────────────────────────────────────────────────────"

for test_file in "${TEST_FILES[@]}"; do
  TOTAL=$((TOTAL + 1))
  test_name=$(basename "$test_file")

  if test_output=$(run_with_timeout 15 node "$test_file" 2>&1); then
    echo -e "${GREEN}✓${NC} $test_name"
    PASSED=$((PASSED + 1))
  else
    echo -e "${RED}✗${NC} $test_name"
    echo "$test_output" | tail -n 40 | sed 's/^/    /'
    FAILED=$((FAILED + 1))
  fi
done

echo ""
echo "────────────────────────────────────────────────────────────────"

# Optional performance test
if [ "$RUN_PERF" -eq 1 ]; then
  echo ""
  echo "📊 Running performance test..."
  echo "────────────────────────────────────────────────────────────────"
  if run_with_timeout 30 node "$PERF_TEST" > /tmp/perf_test.log 2>&1; then
    echo -e "${GREEN}✓${NC} $(basename "$PERF_TEST")"
    PASSED=$((PASSED + 1))
    TOTAL=$((TOTAL + 1))
    cat /tmp/perf_test.log
  else
    echo -e "${RED}✗${NC} $(basename "$PERF_TEST")"
    FAILED=$((FAILED + 1))
    TOTAL=$((TOTAL + 1))
    cat /tmp/perf_test.log
  fi
  echo "────────────────────────────────────────────────────────────────"
fi

if [ "$RUN_BROWSER" -eq 1 ]; then
  echo ""
  echo "🌐 Running Chromium watchlist test..."
  if run_with_timeout 60 node "$TESTS_DIR/watchlist-browser.mjs"; then
    PASSED=$((PASSED + 1)); TOTAL=$((TOTAL + 1))
  else
    FAILED=$((FAILED + 1)); TOTAL=$((TOTAL + 1))
  fi
fi

# Summary
echo ""
echo "╔════════════════════════════════════════════════════════════════╗"
echo "║                         TEST SUMMARY                           ║"
echo "╚════════════════════════════════════════════════════════════════╝"
echo ""

if [ $FAILED -eq 0 ]; then
  echo -e "${GREEN}✅ All tests passed!${NC}"
  echo "   Passed:  $PASSED"
  echo "   Failed:  0"
  echo "   Total:   $TOTAL"
  echo ""
  echo "Run with --perf or -p flag to include performance tests:"
  echo "  ./tests/run-all.sh --perf"
  echo ""
  exit 0
else
  echo -e "${RED}❌ Some tests failed${NC}"
  echo "   Passed:  $PASSED"
  echo "   Failed:  $FAILED"
  echo "   Total:   $TOTAL"
  echo ""
  exit 1
fi
