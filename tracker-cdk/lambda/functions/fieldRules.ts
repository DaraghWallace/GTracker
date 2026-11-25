// The ONLY fields a client may send, per table, and what each one must look like.
// This is an ALLOW-list: anything not listed here is never stored (security item 2.4).
// Keys, owners and ids that the server decides (sessionId, userId, sessionExerciseId...) are
// deliberately NOT listed, so a client can never set them through these routes.

type Check = (value: unknown) => boolean;

type FieldRule = {
  check: Check;
  createOnly?: true; // may be sent when creating, but is never changed by an update
};

// --- small building blocks ------------------------------------------------------------------
const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

// a non-blank string of at most `max` characters
const text = (max: number): Check => (v) =>
  typeof v === "string" && v.trim().length > 0 && v.length <= max;

// any string (an empty one is fine) of at most `max` characters
const anyText = (max: number): Check => (v) => typeof v === "string" && v.length <= max;

// null, or a string of at most `max` characters
const nullableText = (max: number): Check => (v) => v === null || anyText(max)(v);

const numberBetween = (min: number, max: number): Check => (v) =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;

const integerBetween = (min: number, max: number): Check => (v) =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

const isBoolean: Check = (v) => typeof v === "boolean";

// "2026-11-09" or a full ISO time such as "2026-11-09T04:30:00.000Z"
const isDateString: Check = (v) =>
  typeof v === "string" && v.length <= 30 && /^\d{4}-\d{2}-\d{2}/.test(v);

// the shape crypto.randomUUID() produces
const isUuid: Check = (v) =>
  typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

// --- the rules, one block per table ------------------------------------------------------------
export const FIELD_RULES: Record<string, Record<string, FieldRule>> = {
  Sessions: {
    dateDone:   { check: isDateString },
    userWeight: { check: numberBetween(0, 500) },
    focus:      { check: nullableText(50) },
    notes:      { check: nullableText(500) },
  },

  SessionExercises: {
    exerciseId:    { check: text(64) },
    exerciseIndex: { check: integerBetween(0, 100) },
    toFailure:     { check: isBoolean },
    sets:          { check: anyText(200) },
  },

  Exercises: {
    exerciseId: { check: isUuid, createOnly: true },
    name:       { check: text(100) },
    group:      { check: text(100) },
    target:     { check: text(100) },
    ppl:        { check: text(100) },
    author:     { check: text(100) },
  },
};

export type PickResult =
  | { ok: true; fields: Record<string, unknown> }
  | { ok: false; reason: string };

// Copies ONLY the allowed fields out of `body`, after checking each one.
//   mode "create": every field must be present (a new item must be complete).
//   mode "update": any subset may be present, but at least one (updates are partial and are
//                  merged into the stored item, so a missing field keeps its stored value).
// Unknown fields are ignored. A field that IS allowed but has the wrong type or size is an error.
export function pickAllowedFields(table: string, body: unknown, mode: "create" | "update"): PickResult {
  const rules = FIELD_RULES[table];
  if (!rules) return { ok: false, reason: "Unknown table" };
  if (!isObject(body)) return { ok: false, reason: "Body must be a JSON object" };

  const fields: Record<string, unknown> = {};

  for (const [name, rule] of Object.entries(rules)) {
    if (mode === "update" && rule.createOnly) continue; // not changeable after creation

    // own properties only, so a body such as {"__proto__": ...} or {"constructor": ...} can't sneak in
    const present = Object.prototype.hasOwnProperty.call(body, name) && body[name] !== undefined;

    if (!present) {
      if (mode === "create") return { ok: false, reason: `Missing field: ${name}` };
      continue;
    }
    if (!rule.check(body[name])) {
      return { ok: false, reason: `Invalid field: ${name}` };
    }
    fields[name] = body[name];
  }

  if (mode === "update" && Object.keys(fields).length === 0) {
    return { ok: false, reason: "No valid fields to update" };
  }

  return { ok: true, fields };
}
