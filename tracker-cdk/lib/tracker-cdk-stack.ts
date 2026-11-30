import * as cdk from 'aws-cdk-lib';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';

import { Construct } from 'constructs';
import { Auth } from './constructs/auth';
import { UserProfiles } from './constructs/user-profiles';
import { Sessions } from './constructs/sessions';
import { Exercises } from "./constructs/exercises";
import { SessionExercises } from "./constructs/sessionExercises";

export class TrackerCdkStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const api = new apigateway.RestApi(this, "TrackerApi", {
      restApiName: "Gym Track Service",
      // Throttling (security item 3.4): a cap on requests per second for every route, so one
      // user or script can't run up the bill or flood the Lambdas. Over the limit, API Gateway
      // answers 429 Too Many Requests. These limits are per route, shared by all users.
      deployOptions: {
        throttlingRateLimit: 20,  // steady requests per second
        throttlingBurstLimit: 40, // short spikes up to this many at once
      },
      defaultCorsPreflightOptions: {
        allowOrigins: apigateway.Cors.ALL_ORIGINS,
        allowMethods: apigateway.Cors.ALL_METHODS,
        allowHeaders: apigateway.Cors.DEFAULT_HEADERS,
      },
    });

    api.addGatewayResponse('Default4xx', {
      type: apigateway.ResponseType.DEFAULT_4XX,
      responseHeaders: {
        'Access-Control-Allow-Origin': "'*'",
        'Access-Control-Allow-Headers': "'*'",
      },
    });

    //userPool, userpoolClient
    const auth = new Auth(this, 'Auth', { api });

    new cdk.CfnOutput(this, "ApiUrl", { value: api.url });
    new cdk.CfnOutput(this, "UserPoolId", { value: auth.userPool.userPoolId });
    new cdk.CfnOutput(this, "UserPoolClientId", { value: auth.userPoolClient.userPoolClientId });

    //table,
    const userProfiles = new UserProfiles(this, 'UserProfiles', {
      userPool: auth.userPool,
      api,
      authorizer: auth.authorizer,
    });

    //table, (c-r-u-d)
    const sessions = new Sessions(this, 'Sessions', {
      api,
      authorizer: auth.authorizer,
      userProfilesTable: userProfiles.table,
      clientsResource: userProfiles.clientsResource,
    });

    //table, Lamda(c-r-u-d)
    new Exercises(this, 'Exercises', { 
      api, 
      authorizer: auth.authorizer 
    });

    //table, Lamda(read by session)
    new SessionExercises(this, 'SessionExercises', { 
      api, 
      authorizer: auth.authorizer,
      sessionsTable: sessions.table,
      userProfilesTable: userProfiles.table,
      coachingResource: userProfiles.coachingResource,
    });
  }
}
