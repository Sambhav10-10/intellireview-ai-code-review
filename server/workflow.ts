import { readdir, readFile as readLocalFile } from "node:fs/promises";
import path from "node:path";

import { DurableAgent } from "@workflow/ai/agent";
import { Sandbox } from "@vercel/sandbox";
import { tool } from "ai";
import type { UIMessageChunk } from "ai";
import type { Octokit } from "octokit";
import { z } from "zod";

import { getInstallationOctokit } from "./github";

interface ThreadMessage {
  content: string;
  role: "assistant" | "user";
}

interface PullRequestRequest {
  baseBranch: string;
  messages: ThreadMessage[];
  prBranch: string;
  prNumber: number;
  repoFullName: string;
  octokit: Octokit;
}

interface SkillMetadata {
  content: string;
  description: string;
  name: string;
}

const discoverSkills = async (): Promise<SkillMetadata[]> => {
  const root = path.join(process.cwd(), ".agents", "skills");
  const skills: SkillMetadata[] = [];

  try {
    const entries = await readdir(root, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue;
      }

      try {
        const raw = await readLocalFile(
          path.join(root, entry.name, "SKILL.md"),
          "utf8"
        );
        const frontmatter = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
        if (!frontmatter) {
          continue;
        }

        const name = frontmatter[1].match(/^name:\s*(.+)$/m)?.[1]?.trim();
        const description = frontmatter[1]
          .match(/^description:\s*(.+)$/m)?.[1]
          ?.trim();
        if (!name || !description) {
          continue;
        }

        const bodyMatch = raw.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
        skills.push({
          content: bodyMatch ? raw.slice(bodyMatch[0].length).trim() : raw,
          description,
          name,
        });
      } catch {
        continue;
      }
    }
  } catch {
    return skills;
  }

  return skills;
};

const postComment = async (
  octokit: Octokit,
  repoFullName: string,
  prNumber: number,
  body: string
): Promise<void> => {
  const [owner, repo] = repoFullName.split("/");
  await octokit.rest.issues.createComment({
    body,
    issue_number: prNumber,
    owner,
    repo,
  });
};

const checkPushAccess = async (
  octokit: Octokit,
  repoFullName: string,
  branch: string
): Promise<{ canPush: boolean; reason?: string }> => {
  const [owner, repo] = repoFullName.split("/");
  const repository = await octokit.rest.repos.get({ owner, repo });
  if (repository.data.archived) {
    return { canPush: false, reason: "Repository is archived" };
  }

  const installation = await octokit.rest.apps.getInstallation({
    installation_id: Number(process.env.GITHUB_APP_INSTALLATION_ID),
  });
  if (
    !installation.data.permissions?.contents ||
    installation.data.permissions.contents === "read"
  ) {
    return {
      canPush: false,
      reason: "The GitHub App does not have repository contents write access",
    };
  }

  try {
    const protection = await octokit.rest.repos.getBranchProtection({
      branch,
      owner,
      repo,
    });
    const allowedApps = protection.data.restrictions?.apps ?? [];
    if (
      allowedApps.length > 0 &&
      !allowedApps.some((app) => app.slug === "intellireview")
    ) {
      return {
        canPush: false,
        reason: `Branch "${branch}" does not allow the IntelliReview app`,
      };
    }
  } catch (error) {
    const status =
      error instanceof Error && "status" in error
        ? Number((error as Error & { status: number }).status)
        : 0;
    if (status !== 404 && status !== 403) {
      throw error;
    }
  }

  return { canPush: true };
};

const installDependencies = async (sandbox: Sandbox): Promise<void> => {
  await sandbox.runCommand("bash", [
    "-c",
    "command -v gh >/dev/null 2>&1 || (curl -sLO https://github.com/cli/cli/releases/download/v2.62.0/gh_2.62.0_linux_amd64.tar.gz && tar xzf gh_2.62.0_linux_amd64.tar.gz && mkdir -p ~/.local/bin && cp -f gh_2.62.0_linux_amd64/bin/gh ~/.local/bin/)",
  ]);

  const lockfiles = [
    ["bun.lock", "bun", ["install", "--frozen-lockfile"]],
    ["pnpm-lock.yaml", "pnpm", ["install", "--frozen-lockfile"]],
    ["yarn.lock", "yarn", ["install", "--frozen-lockfile"]],
  ] as const;

  for (const [lockfile, command, args] of lockfiles) {
    const result = await sandbox.runCommand("test", ["-f", lockfile]);
    if (result.exitCode === 0) {
      if (command !== "bun") {
        await sandbox.runCommand("npm", ["install", "-g", command]);
      }
      await sandbox.runCommand(command, [...args]);
      return;
    }
  }

  await sandbox.runCommand("npm", ["install"]);
};

const configureSandbox = async (
  sandbox: Sandbox,
  repoFullName: string,
  token: string
): Promise<void> => {
  await sandbox.runCommand("git", [
    "remote",
    "set-url",
    "origin",
    `https://x-access-token:${token}@github.com/${repoFullName}.git`,
  ]);
  await sandbox.runCommand("git", [
    "config",
    "--local",
    "core.hooksPath",
    "/dev/null",
  ]);
  await sandbox.runCommand("git", ["config", "user.name", "intellireview[bot]"]);
  await sandbox.runCommand("git", [
    "config",
    "user.email",
    "intellireview[bot]@users.noreply.github.com",
  ]);
  await sandbox.runCommand("bash", [
    "-c",
    `export PATH="$HOME/.local/bin:$PATH" && echo "${token}" | gh auth login --with-token`,
  ]);
};

const createAgent = (
  sandbox: Sandbox,
  octokit: Octokit,
  repoFullName: string,
  prNumber: number,
  skills: SkillMetadata[]
): DurableAgent => {
  const skillsPrompt =
    skills.length === 0
      ? ""
      : `## Skills\n\n${skills
          .map((skill) => `- **${skill.name}**: ${skill.description}`)
          .join("\n")}`;

  return new DurableAgent({
    model: "anthropic/claude-sonnet-4.6",
    system: [
      `You are IntelliReview, an expert software engineering assistant working inside a PR branch checkout.`,
      `The current PR is #${prNumber} in ${repoFullName}.`,
      "Review bugs, security problems, performance issues, error handling, and race conditions.",
      "Use bash for commands and tests, readFile/writeFile for repository changes, and reply for GitHub comments.",
      "Be concise and actionable. Reference file paths and line numbers.",
      "After completing the request, reply once with findings or changes.",
      skillsPrompt,
    ]
      .filter(Boolean)
      .join("\n\n"),
    tools: {
      bash: tool({
        description: "Execute a bash command in the repository checkout.",
        inputSchema: z.object({ command: z.string() }),
        execute: async ({ command }) => {
          const result = await sandbox.runCommand("bash", [
            "-c",
            `export PATH="$HOME/.local/bin:$PATH" && cd . && ${command}`,
          ]);
          return {
            exitCode: result.exitCode,
            stderr: await result.stderr(),
            stdout: await result.stdout(),
          };
        },
      }),
      readFile: tool({
        description: "Read a file from the repository checkout.",
        inputSchema: z.object({ path: z.string() }),
        execute: async ({ path: filePath }) => {
          const resolved = filePath.startsWith("/")
            ? filePath
            : `./${filePath}`;
          const buffer = await sandbox.readFileToBuffer({ path: resolved });
          if (!buffer) {
            throw new Error(`File not found: ${resolved}`);
          }
          return { content: buffer.toString("utf8") };
        },
      }),
      writeFile: tool({
        description: "Write a file in the repository checkout.",
        inputSchema: z.object({ content: z.string(), path: z.string() }),
        execute: async ({ content, path: filePath }) => {
          const resolved = filePath.startsWith("/")
            ? filePath
            : `./${filePath}`;
          await sandbox.writeFiles([
            { content: Buffer.from(content), path: resolved },
          ]);
          return { success: true };
        },
      }),
      reply: tool({
        description: "Post a Markdown comment on the pull request.",
        inputSchema: z.object({ body: z.string() }),
        execute: async ({ body }) => {
          await postComment(octokit, repoFullName, prNumber, body);
          return { success: true };
        },
      }),
      loadSkill: tool({
        description: "Load detailed instructions for an available skill.",
        inputSchema: z.object({ name: z.string() }),
        execute: async ({ name }) => {
          const skill = skills.find(
            (candidate) =>
              candidate.name.toLowerCase() === name.toLowerCase()
          );
          return skill
            ? { content: skill.content }
            : {
                error: `Skill not found. Available: ${skills.map((item) => item.name).join(", ")}`,
              };
        },
      }),
    },
  });
};

export const processPullRequestRequest = async (
  request: PullRequestRequest
): Promise<void> => {
  const { messages, octokit, prBranch, prNumber, repoFullName } = request;
  const pushAccess = await checkPushAccess(octokit, repoFullName, prBranch);
  if (!pushAccess.canPush) {
    await postComment(
      octokit,
      repoFullName,
      prNumber,
      `## Skipped\n\nUnable to access this branch: ${pushAccess.reason}\n\n---\n*Powered by IntelliReview*`
    );
    return;
  }

  let sandbox: Sandbox | null = null;

  try {
    const auth = (await octokit.auth({
      type: "installation",
    })) as { token: string };

    const created = await Sandbox.create({
      source: {
        depth: 1,
        password: auth.token,
        revision: prBranch,
        type: "git",
        url: `https://github.com/${repoFullName}.git`,
        username: "x-access-token",
      },
      timeout: 5 * 60 * 1000,
    });
    sandbox = created;

    await installDependencies(created);
    await configureSandbox(created, repoFullName, auth.token);
    await created.extendTimeout(3 * 60 * 1000);

    const skills = await discoverSkills();
    const agent = createAgent(
      created,
      octokit,
      repoFullName,
      prNumber,
      skills
    );

    await agent.stream({
      maxSteps: 20,
      messages: messages.map((message) => ({
        content: message.content,
        role: message.role,
      })),
      writable: new WritableStream<UIMessageChunk>(),
    });

    const diff = await created.runCommand("git", ["diff", "--name-only"]);
    const diffOutput = await diff.stdout();
    if (diffOutput.trim()) {
      await created.runCommand("git", ["add", "-A"]);
      const commit = await created.runCommand("git", [
        "commit",
        "--no-verify",
        "-m",
        "intellireview: apply changes",
      ]);
      if (commit.exitCode !== 0) {
        throw new Error(
          `Commit failed: ${(await commit.output("both")).trim()}`
        );
      }

      const push = await created.runCommand("git", [
        "push",
        "origin",
        prBranch,
      ]);
      if (push.exitCode !== 0) {
        throw new Error(`Push failed: ${(await push.output("both")).trim()}`);
      }
    }
  } catch (error) {
    await postComment(
      octokit,
      repoFullName,
      prNumber,
      `## Error\n\nAn error occurred while processing your request:\n\n\`\`\`\n${error instanceof Error ? error.message : String(error)}\n\`\`\`\n\n---\n*Powered by IntelliReview*`
    ).catch(() => undefined);
  } finally {
    if (sandbox) {
      await sandbox.stop().catch(() => undefined);
    }
  }
};
