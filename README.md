# Baby Streams Cloud

Baby Streams is a website where two people can watch videos together in sync, chat with English and Chinese translation, play games, and learn each other's language.

Repo (public, code and infrastructure as code): https://github.com/Jacob-Tapper-Pitt/baby-streams-cloud
(Terraform is in `infra/`, deploy workflows are in `.github/workflows/`)

## Group

Group name: Baby Streams

| Name | Pitt email |
|---|---|
| Jacob Tapper | jat402@pitt.edu |

## Architecture

```mermaid
flowchart LR
  Browser --> CloudFront
  CloudFront --> S3
  CloudFront --> APIGateway[API Gateway]
  CloudFront --> ALB
  APIGateway --> Cognito
  APIGateway --> Lambda
  APIGateway --> ALB
  ALB --> Core[ECS core]
  ALB --> LLM[ECS llm]
  Core --> Cognito
  Core --> DynamoDB
  Core --> SQS
  Core --> Polly
  Core --> SecretsManager[Secrets Manager]
  Core --> CloudWatch
  SQS --> Worker[ECS worker]
  S3 --> EventBridge
  EventBridge --> StepFunctions[Step Functions]
  StepFunctions --> Lambda
  StepFunctions --> SQS
  Worker --> S3
```

## Components

- **CloudFront:** the main address for the site. It sends each request to the right place.
- **S3:** stores the website files and the uploaded videos.
- **API Gateway:** handles the API requests and checks that the user is allowed.
- **Cognito:** handles sign up and sign in.
- **Lambda:** checks room links for API Gateway and saves the result of a video conversion.
- **ALB:** sends requests to the ECS services.
- **ECS core:** the main app. It runs the rooms, video sync, chat, uploads, games, and Learn.
- **ECS llm:** the AI model. It translates chat and explains subtitles.
- **ECS worker:** runs background jobs and converts videos.
- **SQS:** holds the jobs for the worker.
- **EventBridge and Step Functions:** start a video conversion when an upload finishes.
- **DynamoDB:** stores rooms, the library, and AI usage.
- **Polly:** reads words out loud in Learn.
- **Secrets Manager:** stores the app's secret keys.
- **CloudWatch:** stores the logs and sends alarms.

## How requests flow

1. The user opens the site. CloudFront loads the website from S3.
2. The user signs in. The request goes through API Gateway to the core app, which uses Cognito.
3. The user uploads a video. It goes straight to S3. When it finishes, EventBridge starts Step Functions, and the worker converts the video if it needs to.
4. Both people join the room. The live connection goes from CloudFront to the ALB and the core app, and the video streams from S3.
5. A chat message goes to the core app, which asks the llm service to translate it.

Setup steps are in [docs/SETUP.md](docs/SETUP.md).