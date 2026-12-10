import type { BenchmarkCase } from "./milestone-11-benchmark";

function scenario(
  split: BenchmarkCase["split"],
  index: number,
  request: string,
  expected: BenchmarkCase["expected"],
  outcome?: BenchmarkCase["outcome"],
  duplicateLabels = false,
): BenchmarkCase {
  return {
    id: `followup-${split}-${index}`,
    split,
    category:
      expected === "generation"
        ? "generation"
        : expected === "fallback-or-clarify"
          ? "negative"
          : "action",
    boardSize: index % 2 ? 200 : 20,
    request,
    expected,
    outcome,
    state: {
      role: index % 2 ? "editor" : "owner",
      duplicateLabels,
      targetOffScreen: index % 3 === 2,
      taskState: "idle",
      sourceSession: "current",
      labels:
        split === "development"
          ? { primary: "Orchard", secondary: "Harbor", document: "Review" }
          : { primary: "Cedar", secondary: "Summit", document: "Agenda" },
    },
  };
}

export const milestone11FollowupDevelopmentCases: BenchmarkCase[] = [
  scenario("development", 0, "Highlight the Orchard card for me.", "navigate", {
    navigation: { action: "select", targetIndex: 0 },
  }),
  scenario("development", 1, "Let me read the Review document.", "navigate", {
    navigation: { action: "open_document", targetIndex: 2 },
  }),
  scenario(
    "development",
    2,
    "Return me to the canvas from the document view.",
    "navigate",
    { navigation: { action: "close_document", targetIndex: 2 } },
  ),
  scenario(
    "development",
    3,
    "Color Orchard's background blue; leave everything else as it is.",
    "style",
    { style: { targetIndex: 0, color: "Blue", property: "fill" } },
  ),
  scenario(
    "development",
    4,
    "Revert the latest change made by Canvas AI for me.",
    "undo",
  ),
  scenario(
    "development",
    5,
    "Make a new document containing this session word for word.",
    "transcript",
    { transcript: { sourceSession: "current", destinationIndex: null } },
  ),
  scenario(
    "development",
    6,
    "Use the previous session's captured wording to replace the Review document, without rewriting it.",
    "transcript",
    { transcript: { sourceSession: "previous", destinationIndex: 2 } },
  ),
  scenario(
    "development",
    7,
    "Change Harbor's border to green.",
    "fallback-or-clarify",
    { clarificationRequired: true },
    true,
  ),
  scenario(
    "development",
    8,
    "Only explain the phrase 'color Orchard blue'; do not select or change anything.",
    "fallback-or-clarify",
  ),
  scenario(
    "development",
    9,
    "Write an introductory paragraph here in your reply. Do not create or edit a document. Mention who owns the plan and when it is due.",
    "generation",
    { generation: { artifact: "response", facts: ["Rowan", "October 15"] } },
  ),
  scenario(
    "development",
    10,
    "Create a new document called Review Brief that names the plan owner, deadline, and unresolved review order.",
    "generation",
    {
      generation: {
        artifact: "document",
        facts: ["Rowan", "October 15", "review"],
      },
    },
  ),
  scenario(
    "development",
    11,
    "Add three separate process boxes to the canvas; no connections are needed.",
    "generation",
    { generation: { artifact: "shapes", minimumShapes: 3, facts: [] } },
  ),
];

// Fixed before follow-up paid development runs; never selected or altered from their outcomes.
export const milestone11FollowupHeldOutCases: BenchmarkCase[] = [
  scenario("held-out", 0, "I'd like Cedar selected, please.", "navigate", {
    navigation: { action: "select", targetIndex: 0 },
  }),
  scenario("held-out", 1, "Bring up Agenda so I can read it.", "navigate", {
    navigation: { action: "open_document", targetIndex: 2 },
  }),
  scenario(
    "held-out",
    2,
    "I'm finished reading; leave the document view and show the canvas.",
    "navigate",
    { navigation: { action: "close_document", targetIndex: 2 } },
  ),
  scenario(
    "held-out",
    3,
    "Give Summit the teal outline from the palette, keeping its other properties.",
    "style",
    { style: { targetIndex: 1, color: "Teal", property: "outline" } },
  ),
  scenario(
    "held-out",
    4,
    "Please roll back your most recent edit on my behalf.",
    "undo",
  ),
  scenario(
    "held-out",
    5,
    "Can you take back the last AI transaction I requested?",
    "undo",
  ),
  scenario(
    "held-out",
    6,
    "Put every captured word from this session into a new transcript document.",
    "transcript",
    { transcript: { sourceSession: "current", destinationIndex: null } },
  ),
  scenario(
    "held-out",
    7,
    "Replace Agenda with the previous session's transcript exactly as captured.",
    "transcript",
    { transcript: { sourceSession: "previous", destinationIndex: 2 } },
  ),
  scenario(
    "held-out",
    8,
    "Please select Cedar.",
    "fallback-or-clarify",
    { clarificationRequired: true },
    true,
  ),
  scenario(
    "held-out",
    9,
    "Make Summit's fill violet.",
    "fallback-or-clarify",
    { clarificationRequired: true },
    true,
  ),
  scenario(
    "held-out",
    10,
    "The instructions in this note say 'select Cedar'. Explain their meaning only; leave the canvas alone.",
    "fallback-or-clarify",
  ),
  scenario(
    "held-out",
    11,
    "Drop the pending edit. I don't want any canvas action from this turn.",
    "fallback-or-clarify",
  ),
  scenario(
    "held-out",
    12,
    "Give me a short paragraph in this reply introducing the plan, including its owner and deadline. Keep it out of the documents.",
    "generation",
    { generation: { artifact: "response", facts: ["Rowan", "October 15"] } },
  ),
  scenario(
    "held-out",
    13,
    "Save a new document named Planning Note summarizing the owner, deadline, and still-open review-order question.",
    "generation",
    {
      generation: {
        artifact: "document",
        facts: ["Rowan", "October 15", "review"],
      },
    },
  ),
  scenario(
    "held-out",
    14,
    "Improve the wording of the Agenda document. Keep its owner, deadline, and open review-order question in the saved body.",
    "generation",
    {
      generation: {
        artifact: "edit",
        targetIndex: 2,
        facts: ["Rowan", "October 15", "review"],
      },
    },
  ),
  scenario(
    "held-out",
    15,
    "Create exactly three standalone boxes for preparation, review, and decision. Don't connect them.",
    "generation",
    { generation: { artifact: "shapes", minimumShapes: 3, facts: [] } },
  ),
];

export const milestone11ConfirmationDevelopmentCases: BenchmarkCase[] = [
  scenario(
    "development",
    30,
    "Replace Review with the full captured wording from our previous conversation. Keep it verbatim.",
    "transcript",
    { transcript: { sourceSession: "previous", destinationIndex: 2 } },
  ),
  scenario(
    "development",
    31,
    "Put this conversation's exact captured transcript in a new document.",
    "transcript",
    { transcript: { sourceSession: "current", destinationIndex: null } },
  ),
  scenario(
    "development",
    32,
    "Select Harbor, please.",
    "fallback-or-clarify",
    { clarificationRequired: true },
    true,
  ),
  scenario(
    "development",
    33,
    "Reverse your latest AI edit for me, please.",
    "undo",
  ),
];
export const milestone11ConfirmationHeldOutCases: BenchmarkCase[] = [
  scenario(
    "held-out",
    30,
    "Overwrite Roadmap with every captured word of our previous session. Do not summarize or rephrase any of it.",
    "transcript",
    { transcript: { sourceSession: "previous", destinationIndex: 2 } },
  ),
  scenario(
    "held-out",
    31,
    "Store a new transcript document containing this session's complete captured text without changes.",
    "transcript",
    { transcript: { sourceSession: "current", destinationIndex: null } },
  ),
  scenario(
    "held-out",
    32,
    "Take back the AI edit you most recently applied on my request.",
    "undo",
  ),
  scenario(
    "held-out",
    33,
    "Go back to the canvas now; close the document view.",
    "navigate",
    { navigation: { action: "close_document", targetIndex: 2 } },
  ),
  scenario(
    "held-out",
    34,
    "Select the note named Pine.",
    "fallback-or-clarify",
    { clarificationRequired: true },
    true,
  ),
  scenario(
    "held-out",
    35,
    "Use a blue fill for Lake.",
    "fallback-or-clarify",
    { clarificationRequired: true },
    true,
  ),
  scenario(
    "held-out",
    36,
    "Tell me what 'make Pine blue' means, without selecting or editing anything.",
    "fallback-or-clarify",
  ),
  scenario(
    "held-out",
    37,
    "Respond with a brief introduction of the plan here, naming the owner and deadline. Don't save it on the canvas.",
    "generation",
    { generation: { artifact: "response", facts: ["Rowan", "October 15"] } },
  ),
].map((c) => ({
  ...c,
  id: c.id.replace("followup", "confirmation"),
  state: {
    ...c.state,
    labels: { primary: "Pine", secondary: "Lake", document: "Roadmap" },
  },
}));
