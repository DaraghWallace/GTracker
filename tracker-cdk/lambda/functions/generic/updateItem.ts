import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { APIGatewayProxyEvent } from "aws-lambda";
import { isInGroup } from "../auth";
import { pickAllowedFields } from "../fieldRules";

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

export const handler = async (event: APIGatewayProxyEvent) => {
  const tableName = process.env.TABLE_NAME!;
  const claims = event.requestContext.authorizer?.claims;

  const callerSub = claims?.sub;
  const isAdmin = isInGroup(claims, "admins");

  // Gate 1: who are you? (401)
  if (!callerSub) {
    return reply(401, { error: "Unauthorized" });
  }

  if (!event.pathParameters) {
    return reply(400, { error: "Fail to fetch Path Params" });
  }

  if (!event.body) {
    return reply(400, { error: "event body missing" });
  }

  // Gate 2: build the key for this table. Each table has its own update rule:
  //   Sessions:         owner only. The key includes callerSub, so a session that
  //                     belongs to someone else simply isn't found (404).
  //   SessionExercises: owner only. The key has no user, so we check the
  //                     owner after the lookup (Gate 5).
  //   Exercises:        admin only (checked here). Any admin may edit any exercise.
  let key: Record<string, string | undefined>;
  switch (tableName) {
    case "Sessions":
      key = { sessionId: event.pathParameters.sessionId, userId: callerSub };
      break;
    case "SessionExercises":
      key = { sessionExerciseId: event.pathParameters.sessionExerciseId };
      break;
    case "Exercises":
      if (!isAdmin) {
        return reply(403, { error: "Forbidden" });
      }
      key = { exerciseId: event.pathParameters.exerciseId };
      break;
    default:
      return reply(404, { error: "Path Failure" });
  }

  // Every part of the key must have a value (e.g. the id in the URL was present).
  if (Object.values(key).some((value) => !value)) {
    return reply(400, { error: "Item not specified" });
  }

  // Gate 3: is the body valid JSON? (400). Bad JSON is the caller's fault, not ours.
  let parsed: unknown;
  try {
    parsed = JSON.parse(event.body);
  } catch {
    return reply(400, { error: "Invalid JSON in request body" });
  }

  // Gate 4: keep ONLY the allowed fields, each the right type and size (400).
  // Ids, the owner and the sessionId are not on the list, so a client can never change them
  // (security items 2.2 and 2.4). Rejected here, before any database call.
  const picked = pickAllowedFields(tableName, parsed, "update");
  if (!picked.ok) {
    return reply(400, { error: picked.reason });
  }

  try {
    // Gate 5: does the item exist? (404)
    const existing = await docClient.send(new GetCommand({
      TableName: tableName,
      Key: key,
    }));

    if (!existing.Item) {
      return reply(404, { error: "Item not found" });
    }

    // Gate 6: owner check, ONLY for the table whose key doesn't include the user. (403)
    if (tableName === "SessionExercises" && existing.Item.userId !== callerSub) {
      return reply(403, { error: "Forbidden" });
    }

    // MERGE, don't replace: the stored item, with just the allowed fields changed.
    // So the keys, the owner and sessionId stay exactly as stored, a field the client did not
    // send keeps its value (the old full replace deleted it), and nothing unknown is added.
    await docClient.send(new PutCommand({
      TableName: tableName,
      Item: { ...existing.Item, ...picked.fields },
    }));
  } catch (error) {
    console.error("Failed to update item:", error); // full detail stays in the logs
    return reply(500, { error: "Failed to update" });
  }

  return reply(200, { message: "updated" });
};
