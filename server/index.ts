import crypto from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

import cors from "cors";
import express from "express";
import mongoose from "mongoose";

import { env } from "./env";
import { getGitHubApp, getInstallationOctokit } from "./github";
import { processPullRequestRequest } from "./workflow";

interface ThreadState {
  baseBranch: string;
  prBranch: string;
  prNumber: number;
  repoFullName: string;
  threadId: number;
  updatedAt: Date;
}

const threadSchema = new mongoose.Schema<ThreadState>(
  {
    baseBranch: { required: true, type: String },
    prBranch: { required: true, type: String },
    prNumber: { required: true, type: Number },
    repoFullName: { required: true, type: String },
    threadId: { required: true, type: Number, unique: true },
  },
  { timestamps: true }
);

const ThreadStateModel =
  mongoose.models.ThreadState ||
  mongoose.model<ThreadState>("ThreadState", threadSchema);

const memoryThreads = new Map<number, ThreadState>();

if (env.MONGODB_URI) {
  await mongoose.connect(env.MONGODB_URI);
  console.log("Connected to MongoDB");
}

const app = express();

app.use(
  cors({
    origin: process.env.CORS_ORIGIN ?? true,
  })
);

app.use(
  express.json({
    verify: (request, _response, buffer) => {
      (request as express.Request & { rawBody?: Buffer }).rawBody = buffer;
    },
  })
);

app.get("/api/health", (_request, response) => {
  response.json({ status: "ok", name: "IntelliReview" });
});

app.get("/api/readme", async (_request, response) => {
  try {
    const content = await readFile(path.join(process.cwd(), "README.md"), "utf8");
    response.json({ content });
  } catch (error) {
    response.status(500).json({
      error: error instanceof Error ? error.message : "Unable to read README",
    });
  }
});

const verifyWebhook = (
  rawBody: Buffer,
  signatureHeader: string | undefined
): boolean => {
  if (!signatureHeader) {
    return false;
  }

  const [algorithm, signature] = signatureHeader.split("=");
  if (algorithm !== "sha256" || !signature) {
    return false;
  }

  const expected = crypto
    .createHmac("sha256", env.GITHUB_APP_WEBHOOK_SECRET)
    .update(rawBody)
    .digest("hex");

  const provided = Buffer.from(signature, "hex");
  const digest = Buffer.from(expected, "hex");
  return (
    provided.length === digest.length &&
    crypto.timingSafeEqual(provided, digest)
  );
};

interface WebhookPayload {
  action?: string;
  issue?: {
    number: number;
  };
  comment?: {
    body?: string;
    id: number;
  };
  repository?: {
    full_name: string;
  };
  installation?: {
    id: number;
  };
}

app.post(
  "/api/webhooks",
  async (
    request: express.Request & { rawBody?: Buffer },
    response
  ): Promise<void> => {
    if (!request.rawBody || !verifyWebhook(request.rawBody, request.header("x-hub-signature-256"))) {
      response.status(401).json({ error: "Invalid webhook signature" });
      return;
    }

    const payload = request.body as WebhookPayload;
    if (
      request.header("x-github-event") !== "issue_comment" ||
      payload.action !== "created" ||
      !payload.issue ||
      !payload.comment?.body ||
      !payload.repository
    ) {
      response.status(202).json({ ignored: true });
      return;
    }

    try {
      const octokit = await getInstallationOctokit();
      const appData = await octokit.request("GET /app");
      if (!appData.data) {
        throw new Error("Unable to resolve GitHub App metadata");
      }
      const botLogin = `${appData.data.slug}[bot]`;
      const mention = `@${botLogin}`;

      if (!payload.comment.body.toLowerCase().includes(mention.toLowerCase())) {
        response.status(202).json({ ignored: true });
        return;
      }

      const [owner, repo] = payload.repository.full_name.split("/");
      const prNumber = payload.issue.number;

      await octokit.rest.reactions.createForIssueComment({
        comment_id: payload.comment.id,
        content: "eyes",
        owner,
        repo,
      });

      const { data: pr } = await octokit.rest.pulls.get({
        owner,
        pull_number: prNumber,
        repo,
      });

      const state: ThreadState = {
        baseBranch: pr.base.ref,
        prBranch: pr.head.ref,
        prNumber,
        repoFullName: payload.repository.full_name,
        threadId: payload.issue.number,
        updatedAt: new Date(),
      };

      if (env.MONGODB_URI) {
        await ThreadStateModel.findOneAndUpdate(
          { threadId: state.threadId },
          state,
          { upsert: true, new: true }
        );
      } else {
        memoryThreads.set(state.threadId, state);
      }

      const { data: comments } = await octokit.rest.issues.listComments({
        issue_number: prNumber,
        owner,
        per_page: 100,
        repo,
      });

      const messages = comments.map((comment) => ({
        content: comment.body ?? "",
        role:
          comment.user?.login?.toLowerCase() === botLogin.toLowerCase()
            ? ("assistant" as const)
            : ("user" as const),
      }));

      response.status(202).json({ accepted: true });

      void processPullRequestRequest({
        baseBranch: state.baseBranch,
        messages,
        prBranch: state.prBranch,
        prNumber,
        repoFullName: state.repoFullName,
        octokit,
      });
    } catch (error) {
      response.status(500).json({
        error: error instanceof Error ? error.message : "Webhook processing failed",
      });
    }
  }
);

if (process.env.NODE_ENV === "production") {
  app.use(express.static(path.join(process.cwd(), "dist")));
  app.get("/{*splat}", (_request, response) => {
    response.sendFile(path.join(process.cwd(), "dist", "index.html"));
  });
}

const port = env.PORT;
app.listen(port, () => {
  console.log(`IntelliReview server listening on http://localhost:${port}`);
});
