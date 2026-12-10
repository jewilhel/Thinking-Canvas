export type EntryType = unknown;
export type Question =
  | { type: "noul"; instructions: unknown; criteria: unknown }
  | { type: "choice"; instructions: unknown; criteria: Record<string, unknown> }
  | { type: "score"; instructions: unknown; criteria: unknown[] };
export type Questions = Record<string, Question>;
export function noul(instructions: unknown, criteria: unknown): Question {
  return { type: "noul", instructions, criteria };
}
export function choice(
  instructions: unknown,
  criteria: Record<string, unknown>,
): Question {
  return { type: "choice", instructions, criteria };
}
