// lambda/authorizer/index.js — API Gateway's REQUEST authorizer for the
// routes an owner or a room's member may call (RFC 0001). Owner-only routes
// use API Gateway's own Cognito authorizer; public ones (health, sign-in) none.
//
// Environment: TABLE_APP, COGNITO_USER_POOL_ID, COGNITO_CLIENT_ID.
// Reads only ROOM#<id>/META (its IAM role allows GetItem on bs-app only).
const { decide, policy } = require('./decide');

let doc = null; let verifier = null;
function getDoc() {
  if (!doc) {
    const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
    const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');
    doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  }
  return doc;
}
function getVerifier() {
  if (!verifier) {
    const { CognitoJwtVerifier } = require('aws-jwt-verify');
    verifier = CognitoJwtVerifier.create({ userPoolId: process.env.COGNITO_USER_POOL_ID, tokenUse: 'id', clientId: process.env.COGNITO_CLIENT_ID });
  }
  return verifier;
}

exports.handler = async (event) => {
  const who = await decide({ headers: event.headers || {} }, {
    getRoom: async (roomId) => {
      const { GetCommand } = require('@aws-sdk/lib-dynamodb');
      const r = await getDoc().send(new GetCommand({ TableName: process.env.TABLE_APP, Key: { PK: `ROOM#${roomId}`, SK: 'META' }, ProjectionExpression: 'tenantId, hostToken, guestToken' }));
      return r.Item || null;
    },
    verifyIdToken: (token) => getVerifier().verify(token),
  });
  if (!who) throw new Error('Unauthorized'); // API Gateway's way to answer 401
  return policy(who, event.methodArn);
};
