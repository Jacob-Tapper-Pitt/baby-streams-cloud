# Setting up Baby Streams Cloud, from GitHub to testing it on AWS

Every step, in order. Commands are for **WSL (Ubuntu)** on Windows. Plan on about an hour of your time, plus about 30 minutes waiting for the first deploy.

If a step fails, stop there and send Claude the error (for a GitHub Actions failure: the failed step's log; for something wrong in the app: what you did, what you saw, and the lines from CloudWatch Logs, see Part 8).

---

## Part 0. Decide the repository

The cloud version should live in **its own GitHub repository**, so it can't collide with the laptop version (which is being built separately). These steps use:

```
Jacob-Tapper-Pitt/baby-streams-cloud
```

If you use another name, use it everywhere below instead (it matters in Part 3, where AWS is told which repository may deploy).

---

## Part 1. Put the code on GitHub

### 1.1 Create the empty repository

1. On github.com, top right: **+ → New repository**.
2. Name: `baby-streams-cloud`. Private or public, your choice.
3. **Don't** tick "Add a README", ".gitignore" or "license" (the code has its own).
4. **Create repository**. Leave the page open; you need its address.

### 1.2 Unzip the project into your WSL home

Working inside WSL's own folders is much faster than `/mnt/c/...`.

```bash
cd ~
# Change the path to where your browser saved the zip:
unzip /mnt/c/Users/heyuc/Downloads/baby-streams-cloud.zip
cd baby-streams-cloud
ls        # you should see server.js, worker.js, infra, docs, …
```

### 1.3 Commit it

```bash
git init -b main
git add -A
git commit -m "Baby Streams Cloud"
```

If git asks who you are: `git config --global user.name "Your Name"` and `git config --global user.email "you@example.com"`, then commit again.

### 1.4 Push it

```bash
git remote add origin https://github.com/Jacob-Tapper-Pitt/baby-streams-cloud.git
git push -u origin main
```

When it asks for a password, it wants a **personal access token**, not your GitHub password:

1. github.com → your picture → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Repository access: **Only select repositories → baby-streams-cloud**.
3. Permissions → Repository permissions: **Contents: Read and write** and **Workflows: Read and write** (the second is needed because the code includes `.github/workflows`).
4. Generate, copy it, paste it as the password.

### 1.5 Check that CI runs

On the repository's page, open **Actions**. A run called **ci** starts by itself (the tests, the AWS stand-ins, the Docker builds, the Terraform check). A run called **deploy** also appears and is **skipped**: that's expected until Part 4.

If **ci** fails, send Claude the failed job's log. It doesn't block the next steps.

---

## Part 2. Tools and AWS credentials on your machine

### 2.1 Install Terraform and the AWS CLI

```bash
sudo apt-get update && sudo apt-get install -y unzip curl gnupg lsb-release

# Terraform (from HashiCorp's own package repository)
curl -fsSL https://apt.releases.hashicorp.com/gpg | sudo gpg --dearmor -o /usr/share/keyrings/hashicorp-archive-keyring.gpg
echo "deb [signed-by=/usr/share/keyrings/hashicorp-archive-keyring.gpg] https://apt.releases.hashicorp.com $(lsb_release -cs) main" | sudo tee /etc/apt/sources.list.d/hashicorp.list
sudo apt-get update && sudo apt-get install -y terraform
terraform -version        # must say 1.10 or newer

# AWS CLI v2
cd /tmp && curl -fsSL "https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip" -o awscliv2.zip
unzip -q awscliv2.zip && sudo ./aws/install && cd ~
aws --version
```

### 2.2 Make an administrator user for yourself

Do this in the AWS console, signed in to your account. You need it only for the one-time setup in Part 3; after that, GitHub deploys with its own role.

1. Console search bar: **IAM** → **Users** → **Create user**.
2. User name: `bs-admin`. Leave "console access" unticked. **Next**.
3. **Attach policies directly** → tick **AdministratorAccess** → **Next** → **Create user**.
4. Open **bs-admin** → **Security credentials** tab → **Create access key**.
5. Use case: **Command Line Interface (CLI)**, tick the confirmation, **Next**, **Create access key**.
6. Copy the **Access key** and the **Secret access key** (the secret is shown only once).

### 2.3 Give them to the AWS CLI

```bash
aws configure
#   AWS Access Key ID:      (the access key)
#   AWS Secret Access Key:  (the secret)
#   Default region name:    us-east-1
#   Default output format:  json

aws sts get-caller-identity   # prints your account number and .../bs-admin: it works
```

---

## Part 3. The one-time AWS setup (bootstrap)

This makes three things: the bucket Terraform keeps its state in, the trust that lets GitHub Actions sign in to AWS without stored keys, and the role it signs in as.

```bash
cd ~/baby-streams-cloud/infra/bootstrap
terraform init
terraform apply -var github_repo=Jacob-Tapper-Pitt/baby-streams-cloud
```

It lists what it will create and asks **"Enter a value:"**: type `yes`.

At the end it prints two outputs. Copy them somewhere:

```
deploy_role_arn = "arn:aws:iam::123456789012:role/bs-github-deploy"
state_bucket    = "bs-tfstate-123456789012"
```

**Keep this folder's `terraform.tfstate` file** (it's how Terraform remembers what the bootstrap made; it's git-ignored, so copy it somewhere safe too).

If it fails with *EntityAlreadyExists* for the OpenID Connect provider, the account already has one for GitHub. Adopt it instead of making a new one, then apply again:

```bash
terraform import -var github_repo=Jacob-Tapper-Pitt/baby-streams-cloud aws_iam_openid_connect_provider.github arn:aws:iam::<your account number>:oidc-provider/token.actions.githubusercontent.com
terraform apply -var github_repo=Jacob-Tapper-Pitt/baby-streams-cloud
```

(Never run `terraform destroy` here afterwards: it would delete that shared provider.)

**Newer GitHub accounts** name the repository with numeric ids in the sign-in token (`repo:Jacob-Tapper-Pitt@200233715/baby-streams-cloud@1489091412:…`). If the deploy later fails with *Not authorized to perform sts:AssumeRoleWithWebIdentity*, find the ids in CloudTrail (Part 8) and apply again with `-var github_owner_id=<first id> -var github_repo_id=<second id>`.

---

## Part 4. Connect GitHub to AWS

On the repository's page on GitHub:

### 4.1 Three repository variables

**Settings → Secrets and variables → Actions → Variables** tab (not "Secrets") → **New repository variable**, three times:

| Name | Value |
|---|---|
| `AWS_DEPLOY_ROLE_ARN` | the `deploy_role_arn` from Part 3 |
| `TF_STATE_BUCKET` | the `state_bucket` from Part 3 |
| `ALERT_EMAIL` | your email (alarms and the budget warning go here) |

### 4.2 The `aws` environment

**Settings → Environments → New environment** → name it exactly `aws` → **Configure environment**. Optionally add yourself under **Required reviewers**, so the destroy and scale workflows wait for your click. Save.

---

## Part 5. The first deploy

1. **Actions** → **deploy** (left) → **Run workflow** → branch `main` → **Run workflow**.
   (From now on, every push to `main` runs it by itself.)
2. Open the run and watch the steps. The first one takes **25–35 minutes**: CloudFront alone takes 10–20 minutes to create. Later deploys take about 5–10.
3. When it finishes, the run's **Summary** shows:
   - **Deployed: https://dxxxxxxxxxxxx.cloudfront.net**: your site's address. Bookmark it.
   - **Smoke test**: a list of checks, each proving one path (the site, the API, the socket, the video cookies…). All ✅ means everything is connected.

If a step fails (likely at least once on the first deploy), copy the step's log, especially the lines starting with `Error:`, and send it to Claude. After the fix is pushed, the deploy runs again by itself.

### 5.1 Confirm the two emails from AWS

Within a few minutes you get **"AWS Notification - Subscription Confirmation"** (alarms) and possibly a budget email. Open the first and click **Confirm subscription**, otherwise alarms can't reach you.

---

## Part 6. Test it on the cloud

Use the site address from Part 5. Testing with two devices: your laptop (you, the owner) and your phone, or a second browser in a private window (the partner).

### 6.1 Account and room

1. Open the site → **New here? Create an account** → your email and a password (8+ characters, with a number) → **Create account**.
2. Check your email (and the spam folder) for **"Your Baby Streams code"**, from `no-reply@verificationemail.com`. Enter the 6-digit code → **Confirm**.
3. You're in: **Our room**, the airmail envelope with your partner's link, and both clocks on the postmark.
4. **Copy** the link and open it on your phone (or in a private window). That's the partner. Both of you are now in the same room.

✅ *Proves:* Cognito sign-up and sign-in, tenants, the invite link, CloudFront → API Gateway → core, and the socket through CloudFront's VPC origin.

### 6.2 Upload and watch together

1. On the start page, **Add videos** → choose a short video (1–5 minutes, an MP4 or MKV with sound; for example a Blender open-movie trailer, which are free to use).
2. The upload bar fills (straight to S3). When it says **"Uploaded. Converting it…"**, the library shows it with **"Converting for smooth playback…"**.
3. The conversion runs on the worker, which starts by itself: give it **2–3 minutes to start**, then about the video's own length to convert. To watch it happen: AWS console → **Step Functions** → **bs-uploads** → the newest execution's graph.
4. When it turns ready, select it → **Watch in our room**.
5. Press play on one device: the other plays too. Seek, pause: both follow.
6. In the room: **Settings → Show playback stats** (or the **I** key on a laptop) shows the gap between the two players.

✅ *Proves:* S3 multipart uploads, EventBridge → Step Functions → the worker's conversion → the register Lambda, CloudFront signed cookies, and the sync engine.

### 6.3 Turn on the AI, then chat, subtitles, Explain

The AI service starts **off** (it's the expensive part, about $0.40 an hour).

1. GitHub → **Actions → scale → Run workflow** → **The AI service: on** → **Run workflow**.
2. Wait **10–15 minutes** while it downloads and loads the model. The site's **Status** page (top right on the start page) says **"AI translation: ready"** when it's done.
3. **Chat**: write in English on one device, in Chinese on the other: each sees the other's message translated.
4. **Subtitles**: add an English `.srt` file to the video (upload it with the video under the same name, or from the title's subtitles menu in the room), then choose **"Make Chinese subtitles from the English ones"**. The Chinese track fills in over a minute or two.
5. **Explain**: pause on a subtitle line → **Explain**. The explanation appears in the reader's language (English for you, Chinese on the guest's side).
6. **When you're done with the AI**, run **scale** again with **off**.

✅ *Proves:* the llm service (FastAPI + vLLM on Fargate), SQS jobs and the worker, token metering.

If chat isn't translated after 15 minutes: AWS console → **CloudWatch → Log groups → /bs/llm**, and send Claude the last lines.

### 6.3b Screen sharing across networks (an optional relay)

When you share your screen, your partner gets the picture over a direct connection, well under a second behind. Some networks (mobile data, many in China) can't connect directly; then the picture comes through the server instead, a few seconds behind. A relay (a TURN server) keeps it direct:

1. Create a free Cloudflare account, then in its dashboard open **Realtime → TURN Server → Create**.
2. Copy the **Key ID** and the **API token** it shows.
3. In GitHub: **Settings → Secrets and variables → Actions → Secrets** tab → **New repository secret**, twice: `CLOUDFLARE_TURN_KEY_ID` and `CLOUDFLARE_TURN_API_TOKEN`.
4. Run **Actions → deploy** (or push).

### 6.4 Play and Learn

- **Play → Play together**: Lantern Path (choose any of its 6 levels under the game; Seesaw starts you apart), Tea House (the host makes teas, the guest snacks), Four in a Row, Gomoku, Dots and Boxes, Memory Pairs. Each of you plays on your own screen.
- **Play, further down**: Draw & Guess, Would You Rather, Know Me, the daily question, and the board games (chess, xiangqi, reversi, Gomoku, Connect Four), which can be set aside and resumed a move a day.
- **Learn**: set it up once, then "Start today's session"; the Tone practice is for Chinese.

### 6.5 Look behind the scenes (good for the demo video)

- **The AI's token count:** AWS console → **DynamoDB → Tables → bs-usage → Explore table items**: your `TENANT#…` / `MONTH#…` item, its `used` going up as you chat.
- **The dashboard:** **CloudWatch → Dashboards → bs** (API calls, CPU, the AI's tokens, jobs waiting, conversions).
- **The services:** **ECS → Clusters → bs** (core always 1; worker and llm 0 when idle).
- **A deploy on push:** change a word in `public/index.html`, then `git commit -am "Try a change" && git push`, and watch **Actions → deploy** put it live.

---

## Part 7. Keeping the bill small

Deployed and idle, it costs about **$2 a day** (the core task, the load balancer, the secrets and a few small things). The AI service adds about **$0.40 an hour** while it's on.

- After each session: **Actions → scale → everything: pause** (the AI goes off with it). Everything stops except CloudFront, the load balancer, the API and your data: about $0.60 a day, and **scale → everything: resume** brings it back in about 2 minutes. (A full rebuild takes 25–35 minutes, because CloudFront has to spread its settings to every edge location in the world.)
- Done with it for weeks, or for good: **Actions → destroy** → type `destroy`. Everything goes, uploads and accounts included. A push to `main` (or running **deploy**) brings it all back in about 30 minutes.
- The budget alert emails you at 80% of $40 a month (change `monthly_budget_usd` in `infra/envs/dev/variables.tf`).

**On the free plan**, subtitles from speech (Amazon Transcribe) and the backup translator (Amazon Translate) aren't available. If you upgrade the account to the paid plan (your remaining credits still apply), add two more repository variables, `TRANSCRIBE_ENABLED` = `true` and `TRANSLATE_ENABLED` = `true`, and run **deploy**.

---

## Part 8. When something goes wrong: where to look

| What | Where |
|---|---|
| A deploy step failed | GitHub → **Actions** → the run → the red step (copy its log) |
| The site loads but something doesn't work | The site's **Status** page; then **CloudWatch → Log groups**: `/bs/core` (rooms, the API), `/bs/worker` (uploads, jobs), `/bs/llm` (the AI) |
| A service keeps restarting | **ECS → Clusters → bs → Services → (the service) → Tasks**, the stopped task's **Stopped reason** |
| An upload never becomes ready | **Step Functions → bs-uploads**: the failed execution shows which step and why |
| Alarms | Your email; **CloudWatch → Alarms** |
| *Not authorized to perform sts:AssumeRoleWithWebIdentity* (GitHub can't sign in to AWS) | `aws cloudtrail lookup-events --region us-east-1 --lookup-attributes AttributeKey=EventName,AttributeValue=AssumeRoleWithWebIdentity --max-results 3`: the refused event's `userName` is the subject GitHub sent; the deploy role must trust it (Part 3) |

Send Claude what you see there, and what you were doing.
