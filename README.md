# OpenReview

OpenReview is an open-source, self-hosted AI code review bot for GitHub pull requests. It connects to a GitHub App, receives pull request conversation events, runs an AI agent in an isolated Vercel Sandbox, and can review changes or modify files directly on the PR branch.

The application is built with Next.js 16, React 19, the Vercel Workflow SDK, Vercel Sandbox, and the Chat GitHub adapter. It uses Claude Sonnet 4.6 as its default durable agent model.

## Features

- Reviews pull request diffs for bugs, security issues, performance problems, missing error handling, and race conditions
- Responds to mentions and subscribed GitHub thread messages
- Supports follow-up requests in pull request conversations
- Runs fixes, formatting, linting, tests, and codebase exploration
- Edits files in an isolated sandbox and commits changes to the PR branch
- Reuses repository-specific skills from `.agents/skills`
- Checks repository and branch permissions before making changes
- Stops sandbox execution and reports workflow failures through the pull request
- Supports Redis-backed conversation state or in-memory state

## How It Works

1. A GitHub webhook reaches `POST /api/webhooks`.
2. The Chat GitHub adapter validates the event and identifies the pull request thread.
3. Mentioning the app starts a durable workflow.
4. OpenReview validates push access and obtains an installation token.
5. A Vercel Sandbox checks out the pull request branch.
6. The agent discovers repository skills and processes the request with bash, file, and GitHub tools.
7. If files changed, OpenReview commits and pushes them to the PR branch.
8. The sandbox is stopped and findings or failures are posted back to the thread.

Reacting to an OpenReview comment with thumbs up can rerun the workflow using the saved thread state. Reacting with thumbs down or a confused emoji asks OpenReview to skip the requested action.

## Technology Stack

- Next.js 16 App Router
- React 19
- TypeScript
- Tailwind CSS 4
- Vercel Workflow and Workflow AI
- Vercel Sandbox
- GitHub App API through Octokit
- Chat GitHub adapter
- AI SDK / Durable Agent
- Redis or in-memory chat state
- Streamdown for README rendering

## Prerequisites

- Bun 1.3.9 or Node.js 20+
- A Vercel account for deployment and sandbox/workflow infrastructure
- A GitHub organization or account where you can create a GitHub App
- Access to the configured AI model/provider

## Environment Variables

Create a `.env.local` file for local development:

```dotenv
GITHUB_APP_ID=
GITHUB_APP_INSTALLATION_ID=
GITHUB_APP_PRIVATE_KEY="-----BEGIN RSA PRIVATE KEY-----\n...\n-----END RSA PRIVATE KEY-----"
GITHUB_APP_WEBHOOK_SECRET=

# Optional: Redis-backed thread state
REDIS_URL=

# Optional: bypass environment validation
SKIP_ENV_VALIDATION=
```

| Variable | Required | Description |
| --- | --- | --- |
| `GITHUB_APP_ID` | Yes | Numeric GitHub App ID |
| `GITHUB_APP_INSTALLATION_ID` | Yes | Installation ID for the repository or organization |
| `GITHUB_APP_PRIVATE_KEY` | Yes | GitHub App private key; `\n` sequences are converted to newlines |
| `GITHUB_APP_WEBHOOK_SECRET` | Yes | Secret used to validate GitHub webhook signatures |
| `REDIS_URL` | No | Redis connection URL. Without it, thread state is kept in memory |
| `SKIP_ENV_VALIDATION` | No | Set to a truthy value to skip T3 environment validation |

`SKIP_ENV_VALIDATION` should only be used for non-production diagnostics. Do not commit private keys or webhook secrets.

## Create and Configure the GitHub App

1. Create a GitHub App under your organization or account settings.
2. Set the webhook URL to:

   ```text
   https://<your-deployed-domain>/api/webhooks
   ```

3. Generate and save a webhook secret.
4. Generate a private key and keep the PEM contents for `GITHUB_APP_PRIVATE_KEY`.
5. Enable repository permissions appropriate for review and optional code changes:
   - **Contents:** Read and write
   - **Issues:** Read and write
   - **Pull requests:** Read and write
   - **Metadata:** Read
6. Subscribe to pull request, pull request review, pull request review comment, and issue comment webhook events.
7. Install the app on the repositories OpenReview should access.
8. Copy the app ID and installation ID into the environment variables.

The installation must have write access to Contents if the agent should commit fixes. A read-only installation can review pull requests but cannot push changes. OpenReview also refuses archived repositories and branches blocked from the app by push restrictions.

## Local Development

Install dependencies:

```bash
bun install
```

Add the environment variables described above, then start the Next.js development server:

```bash
bun run dev
```

Open `http://localhost:3000`. GitHub webhooks require a publicly reachable URL, so expose the local server with an HTTPS tunnel or test through a deployment.

Available scripts:

| Command | Purpose |
| --- | --- |
| `bun run dev` | Start the development server |
| `bun run build` | Create a production build |
| `bun run start` | Start the production server |
| `bun run check` | Run Ultracite checks |
| `bun run fix` | Apply Ultracite fixes |

## Deployment

Deploy the Next.js application to Vercel and provide all required GitHub App variables in the project environment settings. The deployment must support Vercel Workflow and Vercel Sandbox features.

After deployment:

1. Update the GitHub App webhook URL to the deployed `/api/webhooks` endpoint.
2. Install or update the app on the target repositories.
3. Confirm that the app permissions allow the required pull request and contents access.
4. Mention the app in a pull request comment and verify that it adds an eyes reaction.

For production thread state, set `REDIS_URL`. The in-memory adapter is process-local and is intended for local development or simple deployments only.

## Using OpenReview

Mention the GitHub App in a pull request comment:

```text
@openreview review this pull request
```

Examples:

```text
@openreview find bugs in this change
@openreview fix the failing lint errors
@openreview explain the changes in src/components
@openreview add tests for the edge cases
@openreview check this PR for security vulnerabilities
```

OpenReview reads the full thread, checks out the PR branch in a sandbox, runs the agent, and posts its response. If it makes file changes and push access is available, it commits and pushes them to the PR branch.

## Repository Skills

OpenReview discovers `SKILL.md` files under `.agents/skills`. Each skill must contain frontmatter with a name and description:

```yaml
---
name: example-review
description: Specialized guidance for reviewing a particular framework or subsystem.
---

# Example Review

Add the detailed instructions the agent should follow.
```

The agent receives skill names and descriptions first, then loads the complete skill only when relevant to the request.

## Project Structure

```text
app/
  api/webhooks/route.ts       GitHub webhook endpoint
  components/readme.tsx       README renderer
  page.tsx                    Renders the repository README
  layout.tsx                  Application metadata and analytics
lib/
  agent.ts                    Durable AI agent configuration
  bot.ts                      GitHub Chat adapter and event handlers
  github.ts                   GitHub App and installation authentication
  skills.ts                   Skill parsing and prompt generation
  tools/                      Bash, file, reply, and skill tools
workflow/
  index.ts                    Main bot workflow
  steps/                      Sandbox, GitHub, and agent workflow steps
.agents/skills/               Repository-specific agent skills
```

## Security and Operational Notes

- GitHub private keys, webhook secrets, installation tokens, and Redis URLs must be treated as secrets.
- Workflow steps use installation-scoped GitHub tokens rather than personal access tokens.
- The agent executes in a Vercel Sandbox and is limited to the checked-out repository and available tools.
- Sandbox lifetime is limited to five minutes.
- OpenReview stops its sandbox even if the agent or a workflow step fails.
- Pushes require write access to repository contents and are skipped if branch restrictions or repository state block the app.
- A Redis URL is recommended in serverless or multi-instance deployments so thread state is not process-local.

## Contributing

1. Create a branch from the active development branch.
2. Install dependencies with `bun install`.
3. Make focused changes.
4. Run `bun run check`.
5. Run `bun run build` before submitting major changes.
6. Open a pull request with verification steps and any required environment setup.
