# Setup

These are the steps to deploy Baby Streams Cloud to AWS and test it.

## 1. Put the code on GitHub

Make an empty repo on GitHub, then push the project to it:

```bash
cd ~/baby-streams-cloud
git init -b main
git add -A
git commit -m "Baby Streams Cloud"
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```

## 2. Install the tools

Install Terraform and the AWS CLI, then sign in with an AWS user that has admin access:

```bash
aws configure
aws sts get-caller-identity
```

## 3. Run the one-time setup

This makes the Terraform state bucket and the role GitHub uses to deploy.

```bash
cd infra/bootstrap
terraform init
terraform apply -var github_repo=<your-username>/<your-repo>
```

If GitHub's sign-in uses numeric IDs, add `-var github_owner_id=<id> -var github_repo_id=<id>`.

## 4. Connect GitHub to AWS

In the GitHub repo, go to Settings → Secrets and variables → Actions → Variables and add:

- `AWS_DEPLOY_ROLE_ARN`: the `deploy_role_arn` from step 3
- `TF_STATE_BUCKET`: the `state_bucket` from step 3
- `ALERT_EMAIL`: your email

Then go to Settings → Environments and make an environment called `aws`.

## 5. Deploy

Go to Actions → deploy → Run workflow. After this, every push to `main` deploys. The first deploy takes about 30 minutes. The site address is in the run's summary.

## 6. Test it

1. Make an account and sign in.
2. Open your partner's link on a second device.
3. Upload a short video and play it on both devices.
4. Turn on the AI with Actions → scale → AI service: on, then try chat.
5. Try a game in Play and a session in Learn.

## 7. Save money

- Between uses: Actions → scale → everything: pause. Use resume to start it again.
- When done for good: Actions → destroy.

## If something breaks

- Deploy failed: open the failed step in GitHub Actions and read the error.
- The site has a problem: check CloudWatch → Log groups (`/bs/core`, `/bs/worker`, `/bs/llm`).
