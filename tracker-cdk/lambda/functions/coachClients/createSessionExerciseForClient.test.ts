import { handler } from './createSessionExerciseForClient';

const fakeProfiles: Record<string, any> = {
  CLIENT_1: { userId: "CLIENT_1", currentTrainerId: "TRAINER_1" },
  CLIENT_2: { userId: "CLIENT_2", currentTrainerId: "SOMEONE_ELSE" },
};

// SESSION_DUP exists twice (same id, two owners): the lookup must refuse it.
const fakeSessions: Record<string, any[]> = {
  SESSION_1:   [{ sessionId: "SESSION_1", userId: "CLIENT_1" }],
  SESSION_2:   [{ sessionId: "SESSION_2", userId: "CLIENT_2" }],
  SESSION_DUP: [{ sessionId: "SESSION_DUP", userId: "CLIENT_1" }, { sessionId: "SESSION_DUP", userId: "CLIENT_2" }],
};

// jest only lets a mock factory use variables whose names start with "mock".
let mockLastPutItem: any = null;
let mockFailNextPut = false;

jest.mock('@aws-sdk/lib-dynamodb', () => {
  const actual = jest.requireActual('@aws-sdk/lib-dynamodb');
  return {
    ...actual,
    DynamoDBDocumentClient: {
      from: () => ({
        send: jest.fn((command) => {
          if (command instanceof actual.QueryCommand) {
            const sid = command.input.ExpressionAttributeValues?.[":sid"];
            return Promise.resolve({ Items: fakeSessions[sid] ?? [] });
          }
          if (command instanceof actual.GetCommand) {
            return Promise.resolve({ Item: fakeProfiles[command.input.Key?.userId] });
          }
          if (command instanceof actual.PutCommand) {
            if (mockFailNextPut) return Promise.reject(new Error("DynamoDB exploded"));
            mockLastPutItem = command.input.Item;
          }
          return Promise.resolve({});
        })
      })
    }
  };
});

const trainer = { sub: "TRAINER_1", "cognito:groups": "trainers" };
const goodBody = { exerciseId: "bench", exerciseIndex: 1, toFailure: false, sets: "Wt(reps),25(10)" };

const call = (claims: Record<string, any>, sessionId: string | undefined, body: any) =>
  handler({
    requestContext: { authorizer: { claims } },
    pathParameters: sessionId === undefined ? undefined : { sessionId },
    body: typeof body === "string" ? body : JSON.stringify(body),
  } as any);

beforeEach(() => {
  process.env.SESSIONS_TABLE = "Sessions";
  process.env.USER_PROFILES_TABLE = "UserProfiles";
  process.env.SESSION_EXERCISES_TABLE = "SessionExercises";
  mockLastPutItem = null;
  mockFailNextPut = false;
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

describe('who may call it', () => {
  test('401 with no sub', async () => {
    expect((await call({ sub: null }, "SESSION_1", goodBody)).statusCode).toBe(401);
    expect(mockLastPutItem).toBeNull();
  });

  test('403 for a member', async () => {
    expect((await call({ sub: "M", "cognito:groups": "members" }, "SESSION_1", goodBody)).statusCode).toBe(403);
    expect(mockLastPutItem).toBeNull();
  });

  test('403 when only custom:userType says developer (spoofed role)', async () => {
    expect((await call({ sub: "TRAINER_1", "custom:userType": "developer" }, "SESSION_1", goodBody)).statusCode).toBe(403);
  });

  test("403 when the session belongs to someone else's client", async () => {
    expect((await call(trainer, "SESSION_2", goodBody)).statusCode).toBe(403);
    expect(mockLastPutItem).toBeNull();
  });
});

describe('finding the session', () => {
  test('404 when it does not exist', async () => {
    expect((await call(trainer, "NOPE", goodBody)).statusCode).toBe(404);
  });

  test('409 when two rows share the id (item 2.12)', async () => {
    expect((await call(trainer, "SESSION_DUP", goodBody)).statusCode).toBe(409);
    expect(mockLastPutItem).toBeNull();
  });

  test('400 with no sessionId in the path', async () => {
    expect((await call(trainer, undefined, goodBody)).statusCode).toBe(400);
  });
});

describe('writing the item', () => {
  test('200: ids and owner come from the server', async () => {
    const response = await call(trainer, "SESSION_1", goodBody);
    expect(response.statusCode).toBe(200);
    expect(mockLastPutItem).toMatchObject({ ...goodBody, sessionId: "SESSION_1", userId: "CLIENT_1", createdBy: "TRAINER_1" });
    expect(typeof mockLastPutItem.sessionExerciseId).toBe("string");
  });

  test('extra fields and client-chosen ids are dropped (item 2.4)', async () => {
    await call(trainer, "SESSION_1", { ...goodBody, userId: "VICTIM", sessionId: "OTHER", sessionExerciseId: "FIXED", huge: "x".repeat(5000) });
    expect(Object.keys(mockLastPutItem).sort()).toEqual(
      ["createdBy", "exerciseId", "exerciseIndex", "sessionExerciseId", "sessionId", "sets", "toFailure", "userId"]
    );
    expect(mockLastPutItem.userId).toBe("CLIENT_1");
    expect(mockLastPutItem.sessionId).toBe("SESSION_1");
    expect(mockLastPutItem.sessionExerciseId).not.toBe("FIXED");
  });

  test.each([
    ["invalid JSON", "not json"],
    ["a null body", "null"],
    ["exerciseId is a number", { ...goodBody, exerciseId: 5 }],
    ["exerciseIndex is negative", { ...goodBody, exerciseIndex: -1 }],
    ["toFailure is a string", { ...goodBody, toFailure: "yes" }],
    ["sets is too long", { ...goodBody, sets: "x".repeat(201) }],
    ["sets is missing", { ...goodBody, sets: undefined }],
  ])('400 when %s (nothing written)', async (_name, body) => {
    expect((await call(trainer, "SESSION_1", body)).statusCode).toBe(400);
    expect(mockLastPutItem).toBeNull();
  });

  test('a database failure is a generic 500', async () => {
    mockFailNextPut = true;
    const response = await call(trainer, "SESSION_1", goodBody);
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain("exploded");
  });
});
