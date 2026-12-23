import { BrainError, type Brain, type Flow, type FlowDraft, type VisitorTask } from "@flawly/core";

/**
 * Prepared decisions for the sample shop, so the demo costs nothing and always
 * works. The browser, the clicks and the errors are real. The words are not
 * Claude's, and every screen that shows them says so.
 */
interface Move {
  action: "click" | "fill";
  role: string;
  name: string;
  value: string | null;
  reasoning: string;
  expectation: string;
}
interface ScriptedFlow extends FlowDraft {
  id: string;
  moves: Move[];
  /** Words on the last page that prove success. */
  proof: string;
  good: string;
}

const click = (role: string, name: string, reasoning: string, expectation: string): Move => ({ action: "click", role, name, value: null, reasoning, expectation });
const fill = (name: string, value: string, reasoning: string): Move => ({ action: "fill", role: "textbox", name, value, reasoning, expectation: "The field holds the text." });

export const FLOWS: ScriptedFlow[] = [
  {
    id: "buy-a-tea",
    name: "Buy a tea",
    startPath: "/",
    steps: ["Add a tea to the cart", "Open the cart", "Fill in the checkout form", "Place the order"],
    successCondition: "an order confirmation with an order number is shown",
    proof: "order is confirmed",
    good: "The order went through and a confirmation page appeared.",
    moves: [
      click("button", "Add to cart", "I want to buy a tea, so I add the first one to my cart.", "The cart count goes up."),
      click("link", "Cart (1)", "The cart shows one item. I open it to check out.", "The cart page opens."),
      click("link", "Go to checkout", "The price looks right. I continue to checkout.", "The checkout form opens."),
      fill("Full name", "Alex Tester", "The form asks for my name first."),
      fill("Email", "alex.tester@example.com", "I need an email address for the receipt."),
      fill("Street and number", "Teststrasse 1", "Next is the delivery address."),
      fill("Postcode", "10115", "The postcode belongs to the address."),
      fill("City", "Berlin", "And the city."),
      fill("Card number", "4242424242424242", "This is a test card number, so no real payment is made."),
      click("button", "Place order", "Everything is filled in. I place the order.", "An order confirmation appears."),
    ],
  },
  {
    id: "search-for-a-tea",
    name: "Search for a tea",
    startPath: "/",
    steps: ["Type a word into the search field", "Press Search"],
    successCondition: "only teas that match the word are listed",
    proof: "Results for",
    good: "The search shows only the matching tea.",
    moves: [
      fill("Search teas", "jasmine", "I'm looking for a jasmine tea, so I use the search."),
      click("button", "Search", "I start the search.", "The list shows only matching teas."),
    ],
  },
  {
    id: "change-the-quantity-in-the-cart",
    name: "Change the quantity in the cart",
    startPath: "/tea/first-frost",
    steps: ["Add a tea", "Open the cart", "Press plus"],
    successCondition: "the quantity and the total go up",
    proof: "€19.60",
    good: "The quantity went to 2 and the total doubled.",
    moves: [
      click("button", "Add to cart", "I add this tea to my cart.", "The cart count goes up."),
      click("link", "Cart (1)", "I open the cart to change the amount.", "The cart page opens."),
      click("button", "One more First Frost", "I want two of these, so I press plus.", "The quantity and the total go up."),
    ],
  },
  {
    id: "read-about-a-tea",
    name: "Read about a tea",
    startPath: "/",
    steps: ["Open a tea", "Go back to the list"],
    successCondition: "the tea's page opens and the list comes back",
    proof: "Loose leaf tea",
    good: "The tea page opened and the way back worked.",
    moves: [
      click("link", "Orchard Rooibos", "This one looks nice. I open it to read more.", "The page of this tea opens."),
      click("link", "Back to all teas", "I've read enough, so I go back to the list.", "The list of teas is back."),
    ],
  },
];

/** The prepared flow, but only while its steps and goal are the prepared ones. Anything else would be a made-up result. */
export function preparedFor(flow: Pick<Flow, "id" | "steps" | "successCondition"> & { startUrl?: string }): ScriptedFlow | null {
  const known = FLOWS.find((candidate) => candidate.id === flow.id);
  const same =
    known &&
    known.successCondition === flow.successCondition &&
    known.steps.join("\n") === flow.steps.join("\n") &&
    (!flow.startUrl || new URL(flow.startUrl).pathname + new URL(flow.startUrl).search === known.startPath);
  return same ? known : null;
}

const find = (flow: VisitorTask["flow"]) => {
  const prepared = preparedFor(flow);
  if (!prepared) throw new BrainError(`The scripted demo AI has no prepared decisions for this version of "${flow.name}". Use Claude to test it.`);
  return prepared;
};

/** `pace` is how long a decision takes, in milliseconds, so that people can follow along. */
export function scriptedBrain(pace = 750): Brain {
  const think = (factor = 1) => new Promise((resolve) => setTimeout(resolve, pace * factor));
  return {
    proposeFlows: async () => {
      await think(2.5);
      return FLOWS.map(({ name, startPath, steps, successCondition }) => ({ name, startPath, steps, successCondition }));
    },

    startVisitor: ({ flow }) => {
      const { moves } = find(flow);
      let position: number | null = null;
      let failed = false;
      return {
        next: async ({ report, page }) => {
          await think();
          // After a replay stopped half way, try the step that went wrong once more.
          position ??= report.startsWith("Saved steps were replayed") ? moves.length - 1 : 0;
          failed ||= report.startsWith("Result: failed");
          const move = failed ? undefined : moves[position++];
          if (!move) return { type: "finish", reached: !failed, summary: "Done" };
          const line = page.split("\n").find((text) => text.includes(`${move.role} "${move.name}"`));
          const ref = /\[ref=(\w+)\]/.exec(line ?? "")?.[1] ?? null;
          const { action, value, reasoning, expectation } = move;
          return { type: "act", action, ref, value, reasoning, expectation };
        },
      };
    },

    judge: async ({ flow, finalPage, actions }) => {
      await think(1.5);
      const { proof, good } = find(flow);
      if (finalPage.includes(proof)) {
        return { passed: true, summary: good, title: "", explanation: "", severity: "low", evidence: [], fixPrompt: "" };
      }
      const evidence = [...new Set(actions.join("\n").split("\n").flatMap((line) => /(Request failed: .+|Another element covers .+?)(?:\. Now at \S+)?$/.exec(line.trim())?.[1] ?? []))];
      const known = DIAGNOSES.find(({ sign }) => evidence.some((line) => line.includes(sign)));
      if (known) return { passed: false, evidence, ...known.diagnosis };
      return {
        passed: false,
        summary: "The flow did not end as expected.",
        title: `“${flow.name}” does not reach its goal`,
        explanation: `The visitor could not confirm that ${flow.successCondition}. The scripted demo AI has no prepared explanation for this failure.`,
        severity: "high",
        evidence,
        fixPrompt: `The flow "${flow.name}" fails. Expected: ${flow.successCondition}.\nReproduce it with these steps:\n${flow.steps.map((step) => `- ${step}`).join("\n")}`,
      };
    },
  };
}

const DIAGNOSES = [
  {
    sign: "POST /api/orders returned 500",
    diagnosis: {
      summary: "The order was never confirmed.",
      title: "“Place order” fails and tells the customer nothing",
      explanation:
        "The customer fills in the whole form and presses “Place order”. The server answers with an error, but the page shows no message and no confirmation. The customer can't buy, and can't tell why.",
      severity: "critical" as const,
      fixPrompt: `In the checkout, POST /api/orders returns 500: column "postcode" does not exist.
1. Add the missing "postcode" column to the orders table, or correct the column name in the query.
2. When the request fails, show an error next to the “Place order” button and keep what the customer typed.`,
    },
  },
  {
    sign: "Another element covers",
    diagnosis: {
      summary: "The Search button could not be pressed.",
      title: "On phones, the suggestions cover the Search button",
      explanation:
        "As soon as the customer types, the list of suggestions opens on top of the search field and its button. A tap on “Search” lands on the list instead, so the search never starts.",
      severity: "medium" as const,
      fixPrompt: `On screens up to 760px wide, the suggestion list (ul.suggest) lies on top of the search field and the Search button.
1. Place the list below the search form (top: 100%) at every width.
2. Check on a 412px wide screen that “Search” can be tapped while suggestions are open.`,
    },
  },
];
