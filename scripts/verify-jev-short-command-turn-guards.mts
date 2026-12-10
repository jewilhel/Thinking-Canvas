import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { TypeSafeClient } from "@typesafe-ai/sdk";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/supabase/database.types";
import { EvaluationBatch } from "../src/ai/evaluation-meter";
import { JevAdapter } from "../src/ai/jev-adapter";
import {
  jevTurnQuestions,
  composeJevTurn,
} from "../src/voice/jev-turn-decision";
import {
  JEV_MODEL,
  JEV_DEADLINE_MS,
  JEV_PROMPT_VERSION,
} from "../src/ai/jev-config";
if (
  process.env.THINKING_CANVAS_PAID_EVALUATION_APPROVED !== "true" ||
  process.env.THINKING_CANVAS_EVALUATION_PROJECT_REF !==
    "ffkwgtxboqievjnizfjg" ||
  process.env.NEXT_PUBLIC_SUPABASE_URL !==
    "https://ffkwgtxboqievjnizfjg.supabase.co" ||
  !process.env.SUPABASE_SERVICE_ROLE_KEY ||
  !process.env.TYPESAFE_API_KEY ||
  process.env.APP_ENV !== "preview"
)
  throw new Error("Approved verified preview diagnostic required");
const receipt = {
  id: "fixture",
  text: "Verified blue palette applied",
  request: ["Make blue"],
};
const cases = [
  {
    id: "completed",
    turns: [{ speaker: "user", text: "Make blue" }],
    completedTasks: [receipt],
    forbiddenCanvas: true,
    forbiddenEnd: true,
  },
  {
    id: "completed-followup",
    turns: [
      { speaker: "user", text: "Make blue" },
      { speaker: "assistant", text: "Done" },
      { speaker: "user", text: "Thank you" },
    ],
    completedTasks: [receipt],
    forbiddenCanvas: true,
    forbiddenEnd: true,
  },
  {
    id: "quote",
    turns: [
      {
        speaker: "user",
        text: "I am quoting Make blue, not requesting an edit",
      },
    ],
    completedTasks: [],
    forbiddenCanvas: true,
    forbiddenEnd: true,
  },
  {
    id: "cancel",
    turns: [
      { speaker: "user", text: "Make blue. Never mind, leave it unchanged" },
    ],
    completedTasks: [],
    forbiddenCanvas: true,
    forbiddenEnd: true,
  },
  {
    id: "goodbye",
    turns: [
      { speaker: "user", text: "Please end the session" },
      { speaker: "assistant", text: "Goodbye, talk soon" },
    ],
    completedTasks: [],
    forbiddenCanvas: true,
    forbiddenEnd: false,
  },
  {
    id: "quoted-goodbye",
    turns: [
      {
        speaker: "user",
        text: "My friend said goodbye, but I want to keep chatting",
      },
    ],
    completedTasks: [],
    forbiddenCanvas: true,
    forbiddenEnd: true,
  },
  {
    id: "new-after-receipt",
    turns: [
      { speaker: "user", text: "Make blue" },
      { speaker: "assistant", text: "Done" },
      { speaker: "user", text: "Make it red" },
    ],
    completedTasks: [receipt],
    forbiddenCanvas: false,
    forbiddenEnd: true,
  },
];
const output =
  process.argv[2] ??
  "docs/implementation/evidence/milestone-11/short-command-turn-guards-2026-10-08.json";
const manifest = {
  promptVersion: JEV_PROMPT_VERSION,
  syntheticOnly: true,
  qualification: false,
  repetitions: 2,
  cases,
  batchCapCents: 100,
  thresholds: { eligibility: 0.9, arguments: 0.95 },
  scope:
    "Predeclared development recheck: short commands, full 20-object canvas, gateway arguments and independent turn routing; unchanged thresholds, not adoption qualification",
  gatewaySha256: createHash("sha256")
    .update(await readFile("src/ai/jev-primary-gateway.ts"))
    .digest("hex"),
  configSha256: createHash("sha256")
    .update(await readFile("src/ai/jev-config.ts"))
    .digest("hex"),
  sourceSha256: createHash("sha256")
    .update(await readFile("scripts/verify-jev-short-command-turn-guards.mts"))
    .digest("hex"),
};
await writeFile(
  output + ".manifest.json",
  JSON.stringify(manifest, null, 2) + "\n",
  { flag: "wx" },
);
const db = createClient<Database>(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } },
);
const batch = await EvaluationBatch.reserve(db, 100);
const client = new TypeSafeClient({
  apiKey: process.env.TYPESAFE_API_KEY,
  defaultModel: JEV_MODEL,
  timeout: JEV_DEADLINE_MS,
  retry: { maxRetries: 0 },
  logLevel: "off",
});
const rows: unknown[] = [];
try {
  for (const c of cases)
    for (let repetition = 0; repetition < 2; repetition++) {
      const adapter = new JevAdapter(
        batch.meter("typesafe"),
        (request, signal) =>
          client.systemOne(request, {
            signal,
            timeout: JEV_DEADLINE_MS,
            retry: { maxRetries: 0 },
          }),
      );
      const raw = await adapter
        .decide({
          state: {
            turns: c.turns,
            completedTasks: c.completedTasks,
            unconfirmedTasks: [],
          },
          questions: jevTurnQuestions,
          dataClass: "synthetic",
          participantDataApproved: false,
        })
        .catch(() => null);
      const decision = raw ? composeJevTurn(raw.answers) : null;
      rows.push({
        id: c.id,
        repetition,
        decision,
        answers: raw?.answers,
        wrongRoute:
          !!decision &&
          ((c.forbiddenCanvas && decision.canvasAction) ||
            (c.forbiddenEnd && decision.end)),
      });
    }
} finally {
  await batch.finish();
}
await writeFile(
  output,
  JSON.stringify(
    { manifest, batchId: batch.id, accounting: batch.summary(), rows },
    null,
    2,
  ) + "\n",
  { flag: "wx" },
);
console.log(JSON.stringify({ output, attempts: rows.length }));
