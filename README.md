# Baby Streams Cloud

A private watch-together space for two people far apart: one of you signs up, uploads a film and sends one link; the other opens it on their phone, even from mainland China, and you both see the same moment. Chat is translated between English and Chinese as you go, by a model running in your own AWS account.

Three modes: **Cinema** (your uploads, stream links, a shared screen), **Play** (games for two) and **Learn** (each other's language). What it does, in full: [`docs/SPEC.md`](docs/SPEC.md).

This is the cloud edition (CS 1660/2060 final project, RFC 0001 in [`docs/rfc-0001.docx`](docs/rfc-0001.docx)), forked from the laptop version, whose documents are kept in [`docs/laptop/`](docs/laptop/).

```
Browser ──► CloudFront ──► S3 (the site; /media: HLS by signed cookies)
                       ├─► API Gateway (Cognito / Lambda authorizer) ──► internal ALB ──► core (Node) ──┐
                       └─► /socket.io (VPC origin) ─────────────────────► internal ALB ──► core         │
                                                    core ──► llm (FastAPI + vLLM)   worker ◄── SQS ◄────┘
                       uploads: S3 ──► EventBridge ──► Step Functions ──► worker (ffmpeg) ──► S3
                       data: DynamoDB (bs-app, bs-usage) · secrets: Secrets Manager · CloudWatch
```

## Run it on your machine

You need Docker (on Windows, Docker Desktop with WSL2; working inside your WSL home folder rather than `/mnt/c` is much faster).

```bash
docker compose up --build
```

Then open http://localhost:3000, choose **Create an account**, and use the confirmation code printed in the `core` service's log (`[local cognito] The confirmation code for … is …`). Open **Our room**, copy your partner's link, and open it in another browser to be the guest.

What runs locally, in place of AWS: DynamoDB Local, RustFS (S3), ElasticMQ (SQS), a mock model that answers like vLLM (`--profile vllm` runs the real one on your CPU: slow, about 4 GB), and the worker converting uploads with ffmpeg in place of MediaConvert. Cognito, Translate, Polly and Transcribe are stubs: signing up works (the code is in the log), translation falls back to the text itself when the mock can't, and Learn's voice and subtitles from speech say they aren't available locally.

## Tests

```bash
npm test                                                   # Node: unit and API tests, AWS faked in memory
(cd llm-proxy && python3 -m unittest discover -s tests -t .)  # the llm-proxy
AWS_CONTRACT=1 node --test tests/aws-contract.test.js      # the AWS wrappers against the running local stack
```

## Deploy to AWS

**Step by step, from GitHub to testing it on the cloud: [`docs/SETUP.md`](docs/SETUP.md).** The short version:

Everything is Terraform (`infra/`), deployed by GitHub Actions. Once set up, **a push to `main` deploys**; **Actions → destroy** takes it all down; **Actions → scale** turns the AI service on and off.

**Once, from your machine** (Terraform 1.10+ and the AWS CLI, signed in as an administrator of the account):

```bash
cd infra/bootstrap
terraform init
terraform apply -var github_repo=Jacob-Tapper-Pitt/baby-streams-cloud
```

It prints `state_bucket` and `deploy_role_arn`. In the GitHub repository, under **Settings → Secrets and variables → Actions → Variables**, add:

| Variable | Value |
|---|---|
| `AWS_DEPLOY_ROLE_ARN` | `deploy_role_arn` from above |
| `TF_STATE_BUCKET` | `state_bucket` from above |
| `ALERT_EMAIL` | where alarms and the budget warning go (confirm the email AWS sends) |

and create an **environment** named `aws` (Settings → Environments; add yourself as a required reviewer if you like). Then push to `main`, or run **Actions → deploy**. The first deploy takes 20–30 minutes (CloudFront is slow to create); the run's summary has the site's address.

**The AI service starts off** (it's the expensive part: about $0.40 an hour). Run **Actions → scale** with "on" when you're about to use it; the model takes several minutes to load. Turn it off afterwards. Meanwhile chat isn't translated by our model (on a paid-plan account, Amazon Translate covers it).

**What it costs while deployed**, roughly: the core task, the load balancer and a few small things about $2 a day; the AI service $0.40 an hour while on; the worker about $0.10 an hour while converting. Between sessions, **Actions → scale → everything: pause** stops every server (about $0.60 a day; **resume** takes about 2 minutes). **Actions → destroy** removes everything, uploads and data included; rebuilding takes 25–35 minutes, mostly CloudFront.

**On AWS's free plan**, MediaConvert, Amazon Transcribe and Amazon Translate aren't available, so the worker converts uploads with ffmpeg, subtitles from speech are off, and there's no backup translator. On a paid-plan account, set the repository variables `TRANSLATE_ENABLED` and `TRANSCRIBE_ENABLED` to `true`.

## Layout

| Path | What |
|---|---|
| `server.js` | The core service: rooms, sync, chat, Play, Learn, subtitles, the API |
| `worker.js`, `lib/worker/` | The worker service: translation, Transcribe, the upload probe, local conversion |
| `lib/` | The core's modules; `lib/aws/` wraps every AWS service; `lib/store/` the table and the bucket |
| `public/` | The site (plain HTML, CSS, JS; no build step) |
| `llm-proxy/` | The AI service (FastAPI in front of vLLM) |
| `lambda/` | The API Gateway authorizer and the upload pipeline's steps |
| `pipeline/` | The Step Functions definition |
| `infra/` | Terraform: `bootstrap/` (once per account), `modules/`, `envs/dev/` |
| `.github/workflows/` | `ci` (tests), `deploy` (push to main), `destroy`, `scale` |
| `scripts/` | `build-web.js` (the site for S3), `local/init.sh` (the local stack's tables and queues) |
| `tests/` | The tests; `tests/fixtures/fakeaws/` the in-memory AWS |
| `docs/` | The spec, the AWS plan, the RFC, the port's work list |
