# IntelliReview

IntelliReview is a MERN-stack AI code review platform for GitHub pull requests. It uses React for the web interface, Express and Node.js for the API and GitHub webhook server, MongoDB for persistent thread state, and Vercel Sandbox for isolated pull request workspaces.

When an issue comment mentions the IntelliReview GitHub App, the server verifies the webhook, loads the pull request conversation and repository metadata, creates or retrieves a sandbox checkout, discovers repository skills, and runs a Claude-based software engineering agent.

## Features

- GitHub App issue-comment webhook handling
- HMAC webhook signature verification
- React and Streamdown documentation interface
- MongoDB-backed thread state with process-memory fallback
- Pull request branch and repository checks
- Isolated Vercel Sandbox checkouts
- Repository dependency installation
- Bash, file read, file write, GitHub comment, and skill tools
- Direct commits and pushes to the pull request branch
- Repository-specific `.agents/skills/*/SKILL.md` instructions

## Technology Stack

- MongoDB with Mongoose
- Express 5
- React 19
- Node.js and TypeScript
- Vite
- Octokit
- Vercel Sandbox
- Workflow AI / DurableAgent
- Zod
- Streamdown

## Architecture

```text
GitHub
  -> Express webhook route
  -> MongoDB thread state
  -> GitHub pull request lookup
  -> Vercel Sandbox checkout
  -> IntelliReview agent
  -> GitHub comment / commit / push

React + Vite
  -> /api/readme
  -> Express
```

## Environment Variables

Copy `.env.example` to `.env` and configure:

| Variable | Required | Description |
| --- | --- | --- |
| `GITHUB_APP_ID` | Yes | GitHub App ID |
| `GITHUB_APP_INSTALLATION_ID` | Yes | GitHub App installation ID |
| `GITHUB_APP_PRIVATE_KEY` | Yes | GitHub App PEM private key |
| `GITHUB_APP_WEBHOOK_SECRET` | Yes | GitHub webhook secret |
| `MONGODB_URI` | No | MongoDB connection string |
| `PORT` | No | Express port, default `3001` |
| `CORS_ORIGIN` | No | Allowed Vite origin |
| `NODE_ENV` | No | Set to `production` to serve the Vite build |

Without `MONGODB_URI`, thread state uses an in-memory map and should only be used for development.

## GitHub App Setup

1. Create a GitHub App.
2. Set the webhook URL to `https://<host>/api/webhooks`.
3. Generate a webhook secret.
4. Generate and download a private key.
5. Grant pull request, issue, and repository contents permissions.
6. Install the app on target repositories.
7. Configure the environment variables.

The app needs contents write access to commit and push fixes. Contents read access is sufficient for review-only operation.

## Local Development

Install dependencies:

```bash
bun install
```

Configure `.env`, then start Express and Vite:

```bash
bun run dev
```

- React/Vite: `http://localhost:5173`
- Express API: `http://localhost:3001`

For a public webhook endpoint, expose port `3001` through an HTTPS tunnel or deploy the application.

## Production

Build the React application:

```bash
bun run build
```

Start Express and serve `dist`:

```bash
bun run start
```

Set `MONGODB_URI` and configure MongoDB network access in production.

## Available Scripts

| Command | Purpose |
| --- | --- |
| `bun run dev` | Run Express and Vite concurrently |
| `bun run server` | Run only the Express server |
| `bun run build` | Type-check and build the React application |
| `bun run start` | Serve the Express API and built React application |
| `bun run check` | Run Ultracite checks |
| `bun run fix` | Apply Ultracite fixes |

## Usage

Mention the app in a pull request comment:

```text
@intellireview review this pull request
@intellireview fix the failing lint errors
@intellireview explain the changes
@intellireview check for security vulnerabilities
```

The bot verifies the webhook, creates an isolated checkout, processes the request, posts comments, and pushes valid changes to the pull request head branch when permitted.

## Repository Skills

Place instructions in:

```text
.agents/skills/<skill-name>/SKILL.md
```

Use frontmatter:

```yaml
---
name: example-review
description: Specialized instructions for a framework or subsystem.
---

# Review Instructions

Add detailed guidance here.
```

IntelliReview lists skill names and descriptions in the agent prompt and loads matching skill content through the `loadSkill` tool.

## Project Structure

```text
src/
  App.tsx       React documentation page
  main.tsx      React entry point
  styles.css    Interface styles

server/
  env.ts        Environment loading
  github.ts     Octokit and GitHub App setup
  index.ts      Express API, webhook route, MongoDB state
  workflow.ts   Sandbox and agent orchestration

.agents/skills/ Repository agent skills
dist/            Production React build
```

## Security

- Never commit private keys, webhook secrets, installation tokens, or MongoDB credentials.
- The webhook route verifies `X-Hub-Signature-256`.
- Push access is checked before creating a writable sandbox workflow.
- Archived repositories and restricted branches are rejected.
- Sandbox credentials exist only in the temporary checkout environment.
- Repository content and pull request comments are untrusted inputs.
- MongoDB state should use restricted network access and TLS.
