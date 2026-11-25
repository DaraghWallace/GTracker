import { handler } from './createSessionForClient';

const fakeProfiles: Record<string, any> = {
  CLIENT_1: { userId: "CLIENT_1", currentTrainerId: "TRAINER_1" },
  CLIENT_2: { userId: "CLIENT_2", currentTrainerId: "SOMEONE_ELSE" },
};

let lastPutItem: any = null;

jest.mock('@aws-sdk/lib-dynamodb', () => {
  const actual = jest.requireActual('@aws-sdk/lib-dynamodb');
  return {
    ...actual,
    DynamoDBDocumentClient: {
      from: () => ({
        send: jest.fn((command) => {
          if (command instanceof actual.GetCommand) {
            const clientId = command.input.Key?.userId;
            return Promise.resolve({ Item: fakeProfiles[clientId] });
          }
          if (command instanceof actual.PutCommand) {
            lastPutItem = command.input.Item;
            return Promise.resolve({});
          }
          return Promise.resolve({});
        })
      })
    }
  };
});

const makeEvent = (claims: Record<string, any>, body: any) => ({
  requestContext: { authorizer: { claims } },
  body: typeof body === "string" ? body : JSON.stringify(body),
}) as any;

describe('createSessionForClient handler', () => {
  beforeEach(() => {
    process.env.SESSIONS_TABLE = "Sessions";
    process.env.USER_PROFILES_TABLE = "UserProfiles";
    lastPutItem = null;
  });

  test('returns 401 if unauthenticated', async () => {
    const response = await handler(makeEvent({ sub: null }, { clientId: "CLIENT_1" }));
    expect(response.statusCode).toBe(401);
    expect(lastPutItem).toBeNull();
  });

  test('returns 403 for members group', async () => {
    const response = await handler(
      makeEvent({ sub: "MEMBER_1", "cognito:groups": "members" }, { clientId: "CLIENT_1" })
    );
    expect(response.statusCode).toBe(403);
    expect(lastPutItem).toBeNull();
  });

  test('returns 403 when only custom:userType says developer (spoofed role)', async () => {
    const response = await handler(
      makeEvent({ sub: "TRAINER_1", "custom:userType": "developer" }, { clientId: "CLIENT_1" })
    );
    expect(response.statusCode).toBe(403);
    expect(lastPutItem).toBeNull();
  });

  test('returns 400 if clientId missing', async () => {
    const response = await handler(
      makeEvent({ sub: "TRAINER_1", "cognito:groups": "trainers" }, {})
    );
    expect(response.statusCode).toBe(400);
    expect(lastPutItem).toBeNull();
  });

  test('returns 400 for invalid JSON', async () => {
    const response = await handler(
      makeEvent({ sub: "TRAINER_1", "cognito:groups": "trainers" }, "not json")
    );
    expect(response.statusCode).toBe(400);
    expect(lastPutItem).toBeNull();
  });

  test("returns 403 if trainer is not this client's coach", async () => {
    const response = await handler(
      makeEvent({ sub: "TRAINER_1", "cognito:groups": "trainers" }, { clientId: "CLIENT_2", date: "2026-10-26" }) // belongs to SOMEONE_ELSE
    );
    expect(response.statusCode).toBe(403);
    expect(lastPutItem).toBeNull();
  });

  test('returns 200 and writes session with correct userId/createdBy (trainers)', async () => {
    const response = await handler(
      makeEvent(
        { sub: "TRAINER_1", "cognito:groups": "trainers" },
        { clientId: "CLIENT_1", focus: "Legs", date: "2026-10-26" }
      )
    );
    expect(response.statusCode).toBe(200);
    expect(lastPutItem.userId).toBe("CLIENT_1");
    expect(lastPutItem.createdBy).toBe("TRAINER_1");
    expect(lastPutItem.focus).toBe("Legs");
    expect(lastPutItem.dateDone).toBe("2026-10-26");
  });

  test('returns 200 and writes session with correct userId/createdBy (admins)', async () => {
    const response = await handler(
      makeEvent(
        { sub: "TRAINER_1", "cognito:groups": "admins" },
        { clientId: "CLIENT_1", focus: "Legs", date: "2026-10-26" }
      )
    );
    expect(response.statusCode).toBe(200);
    expect(lastPutItem.userId).toBe("CLIENT_1");
    expect(lastPutItem.createdBy).toBe("TRAINER_1");
  });

  const trainer = { sub: "TRAINER_1", "cognito:groups": "trainers" };

  test('extra fields in the body are not stored (item 2.4)', async () => {
    await handler(makeEvent(trainer, { clientId: "CLIENT_1", date: "2026-10-26", focus: "Legs", userId: "VICTIM", sessionId: "FIXED", isAdmin: true, huge: "x".repeat(5000) }));
    expect(Object.keys(lastPutItem).sort()).toEqual(["createdBy", "dateDone", "focus", "sessionId", "userId"]);
    expect(lastPutItem.userId).toBe("CLIENT_1");
    expect(lastPutItem.sessionId).not.toBe("FIXED");
  });

  test('focus may be left out (stored as null)', async () => {
    const response = await handler(makeEvent(trainer, { clientId: "CLIENT_1", date: "2026-10-26" }));
    expect(response.statusCode).toBe(200);
    expect(lastPutItem.focus).toBeNull();
  });

  test.each([
    ["clientId is a number", { clientId: 5, date: "2026-10-26" }],
    ["clientId is an object", { clientId: { a: 1 }, date: "2026-10-26" }],
    ["clientId is too long", { clientId: "x".repeat(65), date: "2026-10-26" }],
    ["date is missing", { clientId: "CLIENT_1" }],
    ["date is not a date", { clientId: "CLIENT_1", date: "yesterday" }],
    ["date has a time on it", { clientId: "CLIENT_1", date: "2026-10-26T00:00:00Z" }],
    ["focus is a number", { clientId: "CLIENT_1", date: "2026-10-26", focus: 5 }],
    ["focus is too long", { clientId: "CLIENT_1", date: "2026-10-26", focus: "x".repeat(51) }],
  ])('400 when %s (nothing written)', async (_name, body) => {
    const response = await handler(makeEvent(trainer, body));
    expect(response.statusCode).toBe(400);
    expect(lastPutItem).toBeNull();
  });

  test.each(["null", "[]"])('400 when the body is %s', async (raw) => {
    const response = await handler(makeEvent(trainer, raw));
    expect(response.statusCode).toBe(400);
  });
});
