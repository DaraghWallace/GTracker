import { handler } from './create';

// The generic create is only used for the Exercises table (admin only).

jest.mock('@aws-sdk/lib-dynamodb', () => {
  const actual = jest.requireActual('@aws-sdk/lib-dynamodb');
  return {
    ...actual,
    DynamoDBDocumentClient: {
      from: () => ({
        send: jest.fn((command) => {
          if (command instanceof actual.PutCommand) {
            if (mockFailNextPut) return Promise.reject(mockFailNextPut);
            // Real DynamoDB rejects undefined values, so the fake does too.
            for (const [name, value] of Object.entries(command.input.Item ?? {})) {
              if (value === undefined) return Promise.reject(new Error(`undefined value for ${name}`));
            }
            mockPutCommands.push(command.input);
          }
          return Promise.resolve({});
        })
      })
    }
  };
});

// jest only lets a mock factory use variables whose names start with "mock".
let mockPutCommands: any[] = [];
let mockFailNextPut: any = null;

const admin  = { sub: "ADMIN_1", "cognito:groups": "admins" };
const member = { sub: "MEMBER_1", "cognito:groups": "members" };

const goodExercise = () => ({
  exerciseId: "11111111-1111-4111-8111-111111111111",
  name: "Barbell curl", group: "arms", target: "biceps", ppl: "pull", author: "Dev - Dave",
});

async function create(claims: Record<string, any>, body: any, tableName = "Exercises") {
  process.env.TABLE_NAME = tableName;
  return handler({
    requestContext: { authorizer: { claims } },
    body: body === undefined ? undefined : (typeof body === "string" ? body : JSON.stringify(body)),
  } as any);
}

beforeEach(() => {
  mockPutCommands = [];
  mockFailNextPut = null;
  jest.spyOn(console, 'error').mockImplementation(() => {}); // keep test output quiet
});

describe('who may call it', () => {
  test('401 with no sub', async () => {
    const response = await create({ sub: null }, goodExercise());
    expect(response.statusCode).toBe(401);
    expect(mockPutCommands.length).toBe(0);
  });

  test('a member is rejected (403, nothing written)', async () => {
    const response = await create(member, goodExercise());
    expect(response.statusCode).toBe(403);
    expect(mockPutCommands.length).toBe(0);
  });

  test('spoofed custom:userType developer, with no group, is rejected (403)', async () => {
    const response = await create({ sub: "ATTACKER", "custom:userType": "developer" }, goodExercise());
    expect(response.statusCode).toBe(403);
    expect(mockPutCommands.length).toBe(0);
  });

  test('a lookalike group name is rejected (403)', async () => {
    const response = await create({ sub: "ATTACKER", "cognito:groups": "not-admins-lol" }, goodExercise());
    expect(response.statusCode).toBe(403);
  });
});

describe('only the Exercises table', () => {
  test.each(["Sessions", "SessionExercises", "GtUserProfiles", "Whatever"])('%s is refused (404, nothing written)', async (table) => {
    const response = await create(admin, goodExercise(), table);
    expect(response.statusCode).toBe(404);
    expect(mockPutCommands.length).toBe(0);
  });
});

describe('admin creates an exercise', () => {
  test('200, and the item is stamped with the caller', async () => {
    const response = await create(admin, goodExercise());
    expect(response.statusCode).toBe(200);
    expect(mockPutCommands.length).toBe(1);
    expect(mockPutCommands[0].TableName).toBe("Exercises");
    expect(mockPutCommands[0].Item).toMatchObject({ ...goodExercise(), userId: "ADMIN_1" });
  });

  test('a userId in the body is ignored', async () => {
    await create(admin, { ...goodExercise(), userId: "VICTIM" });
    expect(mockPutCommands[0].Item.userId).toBe("ADMIN_1");
  });

  test('extra fields in the body are dropped (item 2.4)', async () => {
    await create(admin, { ...goodExercise(), isAdmin: true, createdBy: "VICTIM", huge: "x".repeat(5000) });
    expect(Object.keys(mockPutCommands[0].Item).sort()).toEqual(
      ["author", "dateDone", "exerciseId", "group", "name", "ppl", "target", "userId"]
    );
  });

  test('the write carries the "must not already exist" condition', async () => {
    await create(admin, goodExercise());
    expect(mockPutCommands[0].ConditionExpression).toBe("attribute_not_exists(exerciseId)");
  });

  test('an exercise that already exists is not replaced (409)', async () => {
    mockFailNextPut = Object.assign(new Error("conditional"), { name: "ConditionalCheckFailedException" });
    const response = await create(admin, goodExercise());
    expect(response.statusCode).toBe(409);
    expect(mockPutCommands.length).toBe(0);
  });
});

describe('bad input (400, nothing written)', () => {
  test('missing body', async () => {
    const response = await create(admin, undefined);
    expect(response.statusCode).toBe(400);
  });

  test('invalid JSON', async () => {
    const response = await create(admin, "not json");
    expect(response.statusCode).toBe(400);
  });

  test.each([
    ["null", "null"], ["an array", "[]"], ["a string", "\"hi\""],
  ])('body is %s', async (_name, raw) => {
    const response = await create(admin, raw);
    expect(response.statusCode).toBe(400);
  });

  test.each([
    ["name is missing",    { name: undefined }],
    ["name is a number",   { name: 5 }],
    ["name is too long",   { name: "x".repeat(101) }],
    ["id is not a uuid",   { exerciseId: "abc" }],
  ])('%s', async (_name, patch) => {
    const response = await create(admin, { ...goodExercise(), ...patch });
    expect(response.statusCode).toBe(400);
    expect(mockPutCommands.length).toBe(0);
  });
});

describe('failures (item 3.1)', () => {
  test('a database error returns 500 with a generic message, not a crash', async () => {
    mockFailNextPut = new Error("DynamoDB exploded");
    const response = await create(admin, goodExercise());
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain("exploded");
  });

  test('error responses carry CORS headers', async () => {
    mockFailNextPut = new Error("DynamoDB exploded");
    const response = await create(admin, goodExercise());
    expect(response.headers["Access-Control-Allow-Origin"]).toBe("*");
  });
});
