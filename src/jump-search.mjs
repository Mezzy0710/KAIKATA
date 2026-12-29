// "Search for a reason": a link that opens a new chat at claude.ai with the question about one sudden move
// already written in the box. Pure. Nothing is sent before the user presses Send there, and the question holds
// only the card, the days, the size of the move and the rules for the search.
const NEW_CHAT = "https://claude.ai/new?q=";

const day = (value) => new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** jump: as jumpIn() or a row of the sudden moves gives it. */
export function searchAddress(name, { up, visible, before, end, endDay, from, day: noticed, moved, versions }) {
  const lines = [
    `Search the web: why did the price of the Magic: The Gathering card "${name}" ${up ? "rise" : "fall"} suddenly around ${day(noticed)}?`,
    "",
    visible ? `On Cardmarket (Europe) it went from €${before.toFixed(2)} on ${day(from)} to €${end.toFixed(2)} on ${day(endDay)}.`
      : `The move was on Cardmarket (Europe), in other versions of the card than the one I looked at. It is compared with ${day(from)}.`,
    `${moved} of its ${versions} versions (printings, regular and foil) moved the same way.`,
    "",
    "Rules for your answer:",
    "- Call anything you find a possible reason, never proof, and say how sure you are.",
    "- A Reddit post alone does not count.",
    "- News about prices in the US only explains this if it fits the move in Europe.",
    "- Look at articles from 90 days before to 14 days after the move, and give each link with its date.",
    "- If you find no good reason, say so. Do not guess.",
    "- No advice to buy or sell."
  ];
  return NEW_CHAT + encodeURIComponent(lines.join("\n"));
}
