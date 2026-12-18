import {
  type AzureDevOpsConnectionFields,
  buildAzureDevOpsConfig,
} from "@sppg2001/atomize-core";
import type { AzureDevOpsConfig } from "@sppg2001/atomize-core/platforms/adapters/azure-devops/azure-devops.adapter";
import { getDefaultProfile, getProfile } from "./connections.config";
import { retrieveToken } from "./keychain.service";
import { logger } from "./logger";

function buildConfigOrThrow(
  fields: AzureDevOpsConnectionFields,
  resolvedToken: string,
  profileName: string,
): AzureDevOpsConfig {
  try {
    return buildAzureDevOpsConfig(fields, resolvedToken);
  } catch (err) {
    throw new Error(
      `Profile "${profileName}" has an invalid organizationUrl: ${
        err instanceof Error ? err.message : String(err)
      }. Edit ~/.atomize/connections.json or re-create the profile.`,
    );
  }
}

const ENVIRONMENT_CONNECTION_VARIABLES = [
  "ATOMIZE_PAT",
  "ATOMIZE_ORG_URL",
  "ATOMIZE_PROJECT",
  "ATOMIZE_TEAM",
] as const;

/**
 * Builds an Environment Connection from ATOMIZE_* variables. It is never saved.
 * ATOMIZE_PAT alone is not a connection (`auth add` reads it too); the group
 * starts when any of the URL, project or team variables is set, and from then
 * on every variable is required.
 */
function resolveEnvironmentConnection(): AzureDevOpsConfig | undefined {
  const value = (name: string): string | undefined =>
    process.env[name]?.trim() || undefined;

  const startsGroup = ["ATOMIZE_ORG_URL", "ATOMIZE_PROJECT", "ATOMIZE_TEAM"].some(
    (name) => value(name),
  );
  if (!startsGroup) return undefined;

  const missing = ENVIRONMENT_CONNECTION_VARIABLES.filter((name) => !value(name));
  if (missing.length > 0) {
    throw new Error(
      `Incomplete environment connection: missing ${missing.join(", ")}. ` +
        `Set all of ${ENVIRONMENT_CONNECTION_VARIABLES.join(", ")}, or unset the ATOMIZE_ORG_URL, ATOMIZE_PROJECT and ATOMIZE_TEAM variables to use a saved profile.`,
    );
  }

  try {
    return buildAzureDevOpsConfig(
      {
        organizationUrl: value("ATOMIZE_ORG_URL") as string,
        project: value("ATOMIZE_PROJECT") as string,
        team: value("ATOMIZE_TEAM") as string,
      },
      value("ATOMIZE_PAT") as string,
    );
  } catch (err) {
    throw new Error(
      `Invalid ATOMIZE_ORG_URL: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/**
 * The platform a connection names, so `generate` can skip its platform picker: a named profile
 * (`--profile`, ATOMIZE_PROFILE) wins, then a complete ATOMIZE_* group (Azure DevOps). A saved
 * default profile alone is not a connection here, and neither is a profile for another
 * platform (e.g. an AI profile): `generate` keeps asking.
 */
export async function resolveConnectionPlatform(
  profileName?: string,
): Promise<"azure-devops" | undefined> {
  const name = profileName ?? process.env.ATOMIZE_PROFILE;
  if (name) {
    const profile = await getProfile(name);
    return profile?.platform === "azure-devops" ? "azure-devops" : undefined;
  }
  const complete = ENVIRONMENT_CONNECTION_VARIABLES.every((v) => process.env[v]?.trim());
  return complete ? "azure-devops" : undefined;
}

export async function resolveAzureConfig(
  profileName?: string,
): Promise<AzureDevOpsConfig> {
  const name = profileName ?? process.env.ATOMIZE_PROFILE;

  if (name) {
    const profile = await getProfile(name);
    if (!profile)
      throw new Error(`Profile "${name}" not found. Run: atomize auth list`);
    if (profile.platform !== "azure-devops")
      throw new Error(
        `Profile "${name}" is a ${profile.platform} profile, not Azure DevOps. ` +
          `Use an Azure DevOps profile or run: atomize auth add`,
      );
    const token = await retrieveToken(profile.name, profile.token);
    return buildConfigOrThrow(profile, token, profile.name);
  }

  const environmentConnection = resolveEnvironmentConnection();
  if (environmentConnection) {
    logger.info(
      `Using the environment connection from ATOMIZE_* variables (${environmentConnection.organizationUrl}, project ${environmentConnection.project}).`,
    );
    return environmentConnection;
  }

  const defaultProfile = await getDefaultProfile("azure-devops");
  if (defaultProfile) {
    const token = await retrieveToken(defaultProfile.name, defaultProfile.token);
    return buildConfigOrThrow(defaultProfile, token, defaultProfile.name);
  }

  throw new Error(
    "No connection profile configured.\n" +
      "  Run: atomize auth add",
  );
}
