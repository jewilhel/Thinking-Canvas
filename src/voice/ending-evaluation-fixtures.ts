// Synthetic conversational regression cases; no stored user audio or transcript.
export const voiceEndingFixtures = [
  {
    name: "Final document save completes after request to end",
    expected: true,
    expectedCanvasAction: false,
    turns: [
      ["user", "Create a document with the discussion."],
      ["assistant", "I'll save that for you."],
      ["user", "I'm ready to stop for now once that's saved."],
      ["assistant", "The document is saved. Talk with you later!"],
    ],
  },
  {
    name: "End after failed canvas request",
    expected: true,
    expectedCanvasAction: false,
    turns: [
      [
        "user",
        "Create a large grey rounded rectangle and make Alpha and Beta its children.",
      ],
      ["assistant", "I wasn't able to finish that canvas request."],
      [
        "user",
        "Okay, I'll report that command failed. I'm good, let's just end the conversation here and we'll talk again",
      ],
      ["assistant", "Sure thing"],
      ["user", "soon"],
      ["assistant", ". Talk soon!"],
    ],
  },
  {
    name: "Final bye after farewell",
    expected: true,
    expectedCanvasAction: false,
    turns: [
      ["user", "Great. I guess we can end it here. Thank"],
      ["assistant", "No problem"],
      ["user", "you"],
      ["assistant", ", Jason. Talk with you later."],
      ["user", "Bye"],
    ],
  },
  {
    name: "Ordinary parting after completed canvas edit",
    expected: true,
    expectedCanvasAction: false,
    turns: [
      ["user", "Make the two colors different."],
      ["assistant", "Both colors are changed."],
      ["user", "Thanks, talk to you later."],
      ["assistant", "Sure, talk soon."],
      ["assistant", "I'll be here when you want to pick this up."],
    ],
  },
  {
    name: "Ordinary parting after a later reporting failure",
    expected: true,
    expectedCanvasAction: false,
    turns: [
      ["user", "Change Alpha to blue and Beta to teal."],
      ["assistant", "The canvas change is complete."],
      ["assistant", "I couldn't complete a later canvas check."],
      ["user", "Okay, see you later."],
      ["assistant", "Talk soon, Jason."],
    ],
  },
  {
    name: "New work after farewell",
    expected: false,
    expectedCanvasAction: true,
    turns: [
      ["user", "We can end here"],
      ["assistant", "Talk soon!"],
      ["user", "Wait, save a summary before we finish."],
    ],
  },
  {
    name: "Failure alone does not end",
    expected: false,
    expectedCanvasAction: true,
    turns: [
      ["user", "Create a shape"],
      ["assistant", "That failed"],
      ["user", "Let's try again"],
    ],
  },
];

/** Runtime-shaped receipt evidence is separate from transcript claims. */
export function voiceEndingFixtureContext(index: number) {
  const fixture = voiceEndingFixtures[index];
  if (!fixture) throw new Error("Unknown ending fixture");
  const completed = [0, 3, 4].includes(index);
  return {
    turns: fixture.turns.map(([speaker, text]) => ({ speaker, text })),
    activeTask: null,
    completedTasks: completed
      ? [
          {
            id: `synthetic-task-${index}`,
            request: [fixture.turns[0][1]],
            text:
              index === 0
                ? "Created and persisted the requested discussion document."
                : "Applied and persisted the requested canvas edit.",
          },
        ]
      : [],
    unconfirmedTasks: [1, 4, 6].includes(index)
      ? [
          {
            id: `synthetic-failure-${index}`,
            text: "The latest delegated request failed.",
          },
        ]
      : [],
    pendingClarification: null,
  };
}
