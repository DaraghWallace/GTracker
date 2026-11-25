import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { APIGatewayProxyEvent } from "aws-lambda";
import { randomUUID } from "crypto";
import { isInGroup } from "../auth";

const docClient = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
};

export const handler = async (event: APIGatewayProxyEvent) => {
  const claims = event.requestContext.authorizer?.claims;
  const trainerId = claims?.sub;
  if (!trainerId) {
    return { statusCode: 401, headers: CORS_HEADERS, body: JSON.stringify({ error: "Unauthorized" }) };
  }

  const isTrainer = isInGroup(claims, "trainers") || isInGroup(claims, "admins");

  if (!isTrainer) {
    return { statusCode: 403, headers: CORS_HEADERS, body: JSON.stringify({ error: "Not a trainer" }) };
  }

  let body: any;
  try {
    body = JSON.parse(event.body ?? "{}");
  } catch {
    return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ error: "Invalid JSON" }) };
  }

  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ error: "Body must be a JSON object" }) };
  }

  // Allow-list (item 2.4): only these three fields are ever read from the body.
  const { clientId, date, focus } = body;

  if (typeof clientId !== "string" || clientId.length < 1 || clientId.length > 64) {
    return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ error: "clientId required" }) };
  }
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ error: "date must be YYYY-MM-DD" }) };
  }
  if (focus !== undefined && focus !== null && (typeof focus !== "string" || focus.length > 50)) {
    return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ error: "Invalid focus" }) };
  }

  try {
    const profile = await docClient.send(new GetCommand({
      TableName: process.env.USER_PROFILES_TABLE!,
      Key: { userId: clientId },
    }));

    if (profile.Item?.currentTrainerId !== trainerId) {
      return { statusCode: 403, headers: CORS_HEADERS, body: JSON.stringify({ error: "Not your client" }) };
    }

    const newItem = {
      sessionId: randomUUID(),
      userId: clientId,
      createdBy: trainerId,
      dateDone: date,
      focus: focus ?? null,
    };

    await docClient.send(new PutCommand({
      TableName: process.env.SESSIONS_TABLE!,
      Item: newItem,
    }));

    return { statusCode: 200, headers: CORS_HEADERS, body: JSON.stringify(newItem) };
  } catch (error) {
    console.error("createSessionForClient failed:", error);
    return { statusCode: 500, headers: CORS_HEADERS, body: JSON.stringify({ error: "Internal server error" }) };
  }
};