import { App, Octokit } from "octokit";

import { env } from "./env";

let app: App | null = null;

export const getGitHubApp = (): App => {
  app ??= new App({
    appId: env.GITHUB_APP_ID,
    privateKey: env.GITHUB_APP_PRIVATE_KEY,
    webhooks: { secret: env.GITHUB_APP_WEBHOOK_SECRET },
  });

  return app;
};

export const getInstallationOctokit = async (): Promise<Octokit> =>
  getGitHubApp().getInstallationOctokit(env.GITHUB_APP_INSTALLATION_ID);
