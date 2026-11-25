import { pickAllowedFields } from './fieldRules';

const goodExercise = {
  exerciseId: "11111111-1111-4111-8111-111111111111",
  name: "Barbell curl", group: "arms", target: "biceps", ppl: "pull", author: "Dev - Dave",
};

describe('Exercises, create (everything required)', () => {
  test('a complete valid body is accepted and copied', () => {
    expect(pickAllowedFields("Exercises", goodExercise, "create")).toEqual({ ok: true, fields: goodExercise });
  });

  test('unknown fields are dropped, not stored', () => {
    const result = pickAllowedFields("Exercises", { ...goodExercise, isAdmin: true, userId: "VICTIM" }, "create");
    expect(result.ok).toBe(true);
    if (result.ok) expect(Object.keys(result.fields).sort()).toEqual(["author", "exerciseId", "group", "name", "ppl", "target"]);
  });

  test.each(["exerciseId", "name", "group", "target", "ppl", "author"])('rejected when %s is missing', (field) => {
    const body: any = { ...goodExercise };
    delete body[field];
    expect(pickAllowedFields("Exercises", body, "create").ok).toBe(false);
  });

  test.each([
    ["id is not a uuid",      { exerciseId: "abc" }],
    ["name is a number",      { name: 5 }],
    ["name is blank",         { name: "   " }],
    ["name is too long",      { name: "x".repeat(101) }],
    ["group is an object",    { group: {} }],
    ["author is null",        { author: null }],
  ])('rejected when %s', (_name, patch) => {
    expect(pickAllowedFields("Exercises", { ...goodExercise, ...patch }, "create").ok).toBe(false);
  });
});

describe('update mode (partial, merged into the stored item)', () => {
  test('a single field is enough', () => {
    expect(pickAllowedFields("Exercises", { name: "Curl" }, "update")).toEqual({ ok: true, fields: { name: "Curl" } });
  });

  test('exerciseId can be sent on create but is IGNORED on update', () => {
    const result = pickAllowedFields("Exercises", { exerciseId: goodExercise.exerciseId, name: "Curl" }, "update");
    expect(result).toEqual({ ok: true, fields: { name: "Curl" } });
  });

  test('a body with no allowed fields is rejected', () => {
    expect(pickAllowedFields("Sessions", { userId: "VICTIM", sessionId: "x" }, "update").ok).toBe(false);
    expect(pickAllowedFields("Sessions", {}, "update").ok).toBe(false);
  });

  test('a wrong type on an allowed field is rejected even when other fields are fine', () => {
    expect(pickAllowedFields("Sessions", { focus: "Legs", userWeight: "80" }, "update").ok).toBe(false);
  });

  test('undefined counts as not sent', () => {
    expect(pickAllowedFields("Sessions", { focus: "Legs", notes: undefined }, "update")).toEqual({ ok: true, fields: { focus: "Legs" } });
  });
});

describe('Sessions', () => {
  test.each([
    ["date only",             { dateDone: "2026-11-09" }],
    ["full ISO time",         { dateDone: "2026-11-09T04:30:00.000Z" }],
    ["weight 0",              { userWeight: 0 }],
    ["weight 500",            { userWeight: 500 }],
    ["focus null",            { focus: null }],
    ["focus empty string",    { focus: "" }],
    ["notes 500 characters",  { notes: "x".repeat(500) }],
  ])('accepts %s', (_name, body) => {
    expect(pickAllowedFields("Sessions", body, "update").ok).toBe(true);
  });

  test.each([
    ["date is not a date",    { dateDone: "yesterday" }],
    ["date is a number",      { dateDone: 20261109 }],
    ["date is too long",      { dateDone: "2026-11-09" + "x".repeat(30) }],
    ["weight is negative",    { userWeight: -1 }],
    ["weight is over 500",    { userWeight: 501 }],
    ["weight is NaN",         { userWeight: NaN }],
    ["weight is Infinity",    { userWeight: Infinity }],
    ["focus is too long",     { focus: "x".repeat(51) }],
    ["notes is too long",     { notes: "x".repeat(501) }],
    ["notes is an array",     { notes: [] }],
  ])('rejects when %s', (_name, body) => {
    expect(pickAllowedFields("Sessions", body, "update").ok).toBe(false);
  });

  test('sessionId and userId are never copied', () => {
    const result = pickAllowedFields("Sessions", { sessionId: "S", userId: "U", focus: "Legs" }, "update");
    expect(result).toEqual({ ok: true, fields: { focus: "Legs" } });
  });
});

describe('SessionExercises', () => {
  test('accepts a normal set update', () => {
    const body = { exerciseId: "bench", exerciseIndex: 2, toFailure: true, sets: "Wt(reps),25(10)" };
    expect(pickAllowedFields("SessionExercises", body, "update")).toEqual({ ok: true, fields: body });
  });

  test('an empty sets string is allowed', () => {
    expect(pickAllowedFields("SessionExercises", { sets: "" }, "update").ok).toBe(true);
  });

  test.each([
    ["index is negative",     { exerciseIndex: -1 }],
    ["index is 101",          { exerciseIndex: 101 }],
    ["index is 1.5",          { exerciseIndex: 1.5 }],
    ["index is a string",     { exerciseIndex: "1" }],
    ["toFailure is a string", { toFailure: "true" }],
    ["sets is too long",      { sets: "x".repeat(201) }],
    ["exerciseId is a number",{ exerciseId: 5 }],
  ])('rejects when %s', (_name, body) => {
    expect(pickAllowedFields("SessionExercises", body, "update").ok).toBe(false);
  });

  test('sessionId and userId are never copied (item 2.2)', () => {
    const result = pickAllowedFields("SessionExercises", { sessionId: "VICTIM_SESSION", userId: "VICTIM", sets: "x" }, "update");
    expect(result).toEqual({ ok: true, fields: { sets: "x" } });
  });
});

describe('odd input', () => {
  test.each([
    ["null", null], ["an array", []], ["a string", "hi"], ["a number", 5], ["undefined", undefined],
  ])('a body that is %s is rejected', (_name, body) => {
    expect(pickAllowedFields("Sessions", body, "update").ok).toBe(false);
  });

  test('an unknown table is rejected', () => {
    expect(pickAllowedFields("GtUserProfiles", { nickname: "x" }, "update").ok).toBe(false);
  });

  test('a prototype-pollution style body does not add fields', () => {
    const body = JSON.parse('{"__proto__": {"focus": "pwned"}, "constructor": {"x": 1}, "notes": "ok"}');
    const result = pickAllowedFields("Sessions", body, "update");
    expect(result).toEqual({ ok: true, fields: { notes: "ok" } });
    expect(({} as any).focus).toBeUndefined();
  });
});
