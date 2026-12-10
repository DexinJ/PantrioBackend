#!/usr/bin/env node
/**
 * Build a public-launch .env from a pasted environment export.
 *
 * Usage:
 *   npm run env:prepare-launch -- <source-env-file>
 *
 * Credentials are copied from the source. Safety and policy settings are
 * normalized explicitly so a test configuration cannot deploy as public.
 */
import { createPrivateKey } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const sourcePath = String(process.argv[2] || "").trim();
if (!sourcePath) {
  console.error("Usage: npm run env:prepare-launch -- <source-env-file>");
  process.exit(1);
}

const sourceText = readFileSync(sourcePath, "utf8");
const source = new Map();
for (const [index, line] of sourceText.split(/\r?\n/).entries()) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) continue;
  const equals = line.indexOf("=");
  if (equals < 1) {
    throw new Error(`Invalid environment line ${index + 1}.`);
  }

  const name = line.slice(0, equals).trim();
  const rawValue = line.slice(equals + 1).trim();
  if (!/^[A-Z_][A-Z0-9_]*$/.test(name)) {
    throw new Error(`Invalid environment name on line ${index + 1}: ${name}`);
  }
  if (source.has(name)) {
    throw new Error(`Duplicate environment variable: ${name}`);
  }

  let value = rawValue;
  if (rawValue.startsWith('"') && rawValue.endsWith('"')) {
    value = JSON.parse(rawValue);
  }
  source.set(name, value);
}

function required(name) {
  const value = String(source.get(name) || "").trim();
  if (!value) throw new Error(`Missing required source variable: ${name}`);
  return value;
}

const output = {
  // Railway injects PORT and RAILWAY_VOLUME_MOUNT_PATH.
  NODE_ENV: "production",
  SQLITE_PATH: "/data/data.sqlite",
  BACKEND_REPLICA_COUNT: "1",
  WEB_CONCURRENCY: "1",

  OPENAI_API_KEY: required("OPENAI_API_KEY"),
  SERPER_API_KEY: required("SERPER_API_KEY"),
  FIREBASE_SERVICE_ACCOUNT_JSON: required(
    "FIREBASE_SERVICE_ACCOUNT_JSON"
  ),

  QUOTA_ENFORCEMENT: "true",
  FREE_TOKEN_QUOTA_WINDOW: "week",
  RECIPE_AI_ESTIMATION: "true",
  RECIPE_ESTIMATION_MODEL: "gpt-6-luna",
  LOG_AI_REQUESTS: "false",
  CHAT_RESPONSES_API: "true",
  STABLE_TOOL_ARRAY: "true",
  RESPONSES_REASONING_OUTPUT_ALLOWANCE: "8000",

  APPLE_BUNDLE_ID: required("APPLE_BUNDLE_ID"),
  APPLE_APP_ID: required("APPLE_APP_ID"),
  APPLE_IAP_KEY_ID: required("APPLE_IAP_KEY_ID"),
  APPLE_IAP_ISSUER_ID: required("APPLE_IAP_ISSUER_ID"),
  APPLE_IAP_PRIVATE_KEY_BASE64: required(
    "APPLE_IAP_PRIVATE_KEY_BASE64"
  ),
  APPLE_ROOT_CERTIFICATES_BASE64_JSON: required(
    "APPLE_ROOT_CERTIFICATES_BASE64_JSON"
  ),
  APPLE_ALLOWED_ENVIRONMENTS: "Production",
  APPLE_ALLOW_SANDBOX_IN_PRODUCTION: "false",
  APPLE_ALLOW_SANDBOX_ORPHAN_CLAIM: "false",

  APPLE_SIGN_IN_CLIENT_ID: required("APPLE_SIGN_IN_CLIENT_ID"),
  APPLE_SIGN_IN_TEAM_ID: required("APPLE_SIGN_IN_TEAM_ID"),
  APPLE_SIGN_IN_KEY_ID: required("APPLE_SIGN_IN_KEY_ID"),
  APPLE_SIGN_IN_PRIVATE_KEY_BASE64: required(
    "APPLE_SIGN_IN_PRIVATE_KEY_BASE64"
  ),
  APPLE_SIGN_IN_TOKEN_ENCRYPTION_KEY_BASE64: required(
    "APPLE_SIGN_IN_TOKEN_ENCRYPTION_KEY_BASE64"
  ),
  APPLE_SIGN_IN_TOKEN_ENCRYPTION_KEY_ID:
    String(source.get("APPLE_SIGN_IN_TOKEN_ENCRYPTION_KEY_ID") || "v1").trim() ||
    "v1",
};

const firebaseAccount = JSON.parse(output.FIREBASE_SERVICE_ACCOUNT_JSON);
if (
  firebaseAccount.type !== "service_account" ||
  !firebaseAccount.project_id ||
  !firebaseAccount.client_email ||
  !firebaseAccount.private_key
) {
  throw new Error(
    "FIREBASE_SERVICE_ACCOUNT_JSON is not a service-account JSON object."
  );
}

const rootCertificates = JSON.parse(
  output.APPLE_ROOT_CERTIFICATES_BASE64_JSON
);
if (
  !Array.isArray(rootCertificates) ||
  rootCertificates.length === 0 ||
  rootCertificates.some(
    (certificate) =>
      typeof certificate !== "string" ||
      Buffer.from(certificate, "base64").length === 0
  )
) {
  throw new Error(
    "APPLE_ROOT_CERTIFICATES_BASE64_JSON must be a non-empty base64 string array."
  );
}

function assertAppleP256Key(encoded, name) {
  let key;
  try {
    key = createPrivateKey(Buffer.from(encoded, "base64").toString("utf8"));
  } catch (error) {
    throw new Error(`${name} is not a valid private key: ${error.message}`);
  }
  if (
    key.asymmetricKeyType !== "ec" ||
    key.asymmetricKeyDetails?.namedCurve !== "prime256v1"
  ) {
    throw new Error(`${name} must be an EC P-256 private key.`);
  }
}

assertAppleP256Key(
  output.APPLE_IAP_PRIVATE_KEY_BASE64,
  "APPLE_IAP_PRIVATE_KEY_BASE64"
);
assertAppleP256Key(
  output.APPLE_SIGN_IN_PRIVATE_KEY_BASE64,
  "APPLE_SIGN_IN_PRIVATE_KEY_BASE64"
);

const encryptionKey = Buffer.from(
  output.APPLE_SIGN_IN_TOKEN_ENCRYPTION_KEY_BASE64,
  "base64"
);
if (encryptionKey.length !== 32) {
  throw new Error(
    "APPLE_SIGN_IN_TOKEN_ENCRYPTION_KEY_BASE64 must decode to exactly 32 bytes."
  );
}
if (!Number.isSafeInteger(Number(output.APPLE_APP_ID))) {
  throw new Error("APPLE_APP_ID must be a numeric App Store id.");
}

const destinationPath = path.resolve(".env");
const lines = [
  "# FridgeVista backend public-launch configuration",
  ...Object.entries(output).map(([name, value]) => `${name}=${value}`),
  "",
];
writeFileSync(destinationPath, lines.join("\n"), {
  encoding: "utf8",
  mode: 0o600,
});

console.log(
  `Wrote ${Object.keys(output).length} launch variables to ${destinationPath}`
);
console.log("Removed test-only flags and obsolete keys from the source configuration.");
