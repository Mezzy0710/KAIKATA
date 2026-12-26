// The cheapest plan, proven: solves the order of exact-model.mjs with HiGHS and hands every solution back
// to the app's own pricing. Runs in exact-worker.mjs, because one call of the solver blocks its thread.
//
// proven: no plan with these offers (and at most that many shipments) is cheaper. It needs both: the solver
// ran to its end, and the app prices every parcel of the solution exactly as the model did. Where it does not
// (two Wizard results that contradict each other, a new price that needs another shipping method), the model
// takes over the app's price for that kind of parcel and is solved again: maybe a better plan, no proof.
import { optimizeCart, planProblem } from "./cart-optimizer.mjs?v=20261228a2";
import { buildExactModel } from "./exact-model.mjs?v=20261228a2";
import { listingKey } from "./plan-choices.mjs?v=20261228a2";

const OPTIMAL = 7, INFEASIBLE = 8, FEASIBLE = 2; // HiGHS: model status, solution status
const CORRECTIONS = 3;
export const SECONDS_PER_PLAN = 20; // for the cheapest plan; each row with fewer shipments gets the rest of SECONDS_IN_ALL, at most this
export const SECONDS_IN_ALL = 60;
const SECONDS_PER_FIGURE = 5;

// input: planChoicesInput() of candidates-flow.mjs. job: { locks, start, atMost, rows }; the app's `state` holds input.context.
// Every loaded offer counts here, also those the search leaves out to stay fast.
export function exactRows({ highs, input: { sellers, every }, job: { locks = [], ...job } }) {
  const locked = new Map(locks.map(({ card, other }) => [card.demandIndex, listingKey(other.offer)]));
  const allows = (offer, demandIndex) => !locked.has(demandIndex) || locked.get(demandIndex) === listingKey(offer);
  return exactPlans({
    ...job, highs, sellers, problem: planProblem(sellers, every, { allows }),
    plan: (picks) => optimizeCart(sellers, every, { allows, picks })
  });
}

// What a swap really does, for the figure beside it: the cheapest plan with that offer and at most `atMost`
// shipments. figures: [{ key, card, other, atMost }], the first `urgent` of them whatever the time; the others
// for `seconds` in all. Yields { key, exact } once each; exact null: not proven, so the first figure stays.
export function* exactFigures({ highs, input, job: { locks = [], figures, urgent = 0, seconds = SECONDS_IN_ALL }, clock = () => performance.now() / 1000 }) {
  const ends = clock() + seconds;
  for (const [index, { key, card, other, atMost }] of figures.entries()) {
    if (index >= urgent && clock() >= ends) return;
    const all = [...locks.filter((lock) => lock.card.demandIndex !== card.demandIndex), { card, other }];
    const [row] = exactRows({ highs, input, job: { locks: all, rows: 1, first: atMost, seconds: SECONDS_PER_FIGURE } });
    yield { key, exact: row?.result && row.proven ? { total: row.result.selectedTotal, parcels: row.result.usedSellers.length, picks: row.result.allocations } : null };
  }
}

// problem: planProblem() of cart-optimizer.mjs. plan(picks): the full optimizer result for a list of picks.
// start: allocations of the best plan known. first: the most shipments of the first row (null: any). rows: how many, each with fewer shipments than the one before. atMost: also look for the cheapest plan with that few shipments.
// Yields after each solved row: { result, proven, atMost } (atMost null: any number). result null and proven: there is no such plan.
export function* exactPlans({ highs, sellers, problem, plan, start = null, first = null, atMost = null, rows = 4, clock = () => performance.now() / 1000, seconds = SECONDS_PER_PLAN, secondsInAll = SECONDS_IN_ALL }) {
  const exact = buildExactModel({ sellers, demands: problem.demands, eligibleByDemand: problem.eligibleByDemand, recordsBySellerIndex: problem.shippingCalibration.recordsBySellerIndex });
  if (!exact) return;
  const ends = clock() + secondsInAll;
  const solve = (limit, from) => {
    const until = Math.min(ends, clock() + seconds);
    let best = null, proven = false, costs = exact.data.colCost;
    for (let round = 0; costs && round <= CORRECTIONS && clock() < until; round += 1) {
      const answer = run(highs, exact, { costs, limit, from, seconds: until - clock() });
      if (!answer.values) return { result: best, proven: round === 0 && answer.ended, atMost: limit };
      const result = plan(exact.picksOf(answer.values));
      if (!result.totalIncomplete && !result.insufficientGroups.length && !(best?.selectedTotal <= result.selectedTotal)) best = result;
      costs = exact.correctedCosts(answer.values, costs, result.sellerCosts);
      proven = round === 0 && answer.ended && !costs;
      if (!answer.ended) break;
    }
    return best || costs !== exact.data.colCost ? { result: best, proven, atMost: limit } : null;
  };
  let limit = first, lowest = null;
  for (let row = 0; row < rows; row += 1) {
    const found = solve(limit, row === 0 ? start : null);
    if (!found) return;
    yield found;
    if (!found.result) break;
    lowest = found.result.usedSellers.length;
    if (lowest <= 1) return;
    limit = lowest - 1;
  }
  if (atMost !== null && lowest !== null && atMost < limit) {
    const found = solve(atMost, null);
    if (found) yield found;
  }
}

// One call of the solver. values null: no plan (ended: there is none).
function run(highs, exact, { costs, limit, from, seconds }) {
  return highs.withModel({ ...exact.data, colCost: costs }, (model) => {
    // In whole cents, a gap below one cent is none.
    model.options.set({ output_flag: false, mip_rel_gap: 0, mip_abs_gap: 0.99, time_limit: seconds });
    if (limit !== null) model.changeRowBounds(exact.limitRow, -Infinity, limit);
    const start = from && exact.valuesOf(from);
    if (start) model.setSolution({ colValue: start });
    model.run();
    const status = model.getModelStatus();
    if (status === INFEASIBLE) return { values: null, ended: true };
    if (model.info.get("primal_solution_status") !== FEASIBLE) return { values: null, ended: false };
    return { values: model.getSolution().colValue, ended: status === OPTIMAL };
  });
}
