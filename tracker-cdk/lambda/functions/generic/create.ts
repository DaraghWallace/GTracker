import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { APIGatewayProxyEvent } from "aws-lambda";
import { isInGroup } from "../auth";
import { pickAllowedFields } from "../fieldRules";

// PART 1: runs ONCE when the Lambda starts. Nothing here can use `event`,
// because `event` doesn't exist yet.
const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
};

const reply = (statusCode: number, body: unknown) => ({
  statusCode,
  headers: CORS_HEADERS,
  body: JSON.stringify(body),
});

// PART 2: runs EVERY time someone calls the API.
//
// This generic create is only wired to the Exercises table. Sessions and SessionExercises have
// their own create Lambdas (createSession.ts, createSessionExercise.ts), so any other table
// name here is a wiring mistake and is refused instead of quietly accepted.
export const handler = async (event: APIGatewayProxyEvent) => {
  // Read the table name here (per call), so tests can change it between tests.
  const tableName = process.env.TABLE_NAME!;

  const claims = event.requestContext.authorizer?.claims;
  const callerSub = claims?.sub;
  const isAdmin = isInGroup(claims, "admins");

  // Check 1: who are you? (401)
  if (!callerSub) {
    return reply(401, { error: "Unauthorized" });
  }

  // Check 2: is this a table this handler may write to? (404)
  if (tableName !== "Exercises") {
    return reply(404, { error: "Path Failure" });
  }

  // Check 3: are you allowed to write to it? (403) Only admins may create exercises.
  if (!isAdmin) {
    return reply(403, { error: "Forbidden" });
  }

  // Check 4: did you send a body? (400)
  if (!event.body) {
    return reply(400, { error: "event body missing" });
  }

  // Check 5: is it valid JSON? (400)
  let parsed: unknown;
  try {
    parsed = JSON.parse(event.body);
  } catch {
    return reply(400, { error: "Invalid JSON in request body" });
  }

  // Check 6: does it have exactly the allowed fields, each the right type and size? (400)
  // Anything else in the body (userId, createdBy, isAdmin...) is never copied.
  const picked = pickAllowedFields(tableName, parsed, "create");
  if (!picked.ok) {
    return reply(400, { error: picked.reason });
  }

  // All checks passed: build the item, stamping the VERIFIED user id on it.
  const newItem = {
    ...picked.fields,
    userId: callerSub,
    dateDone: new Date().toISOString(),
  };

  try {
    await docClient.send(new PutCommand({
      TableName: tableName,
      Item: newItem,
      // Never replace an exercise that already exists (even by another admin).
      ConditionExpression: "attribute_not_exists(exerciseId)",
    }));
  } catch (error: any) {
    if (error?.name === "ConditionalCheckFailedException") {
      return reply(409, { error: "Exercise already exists" });
    }
    console.error("create failed:", error); // full detail stays in the logs
    return reply(500, { error: "Failed to create" });
  }

  return reply(200, { message: `Sent to ${tableName}` });
};
