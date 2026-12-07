#!/usr/bin/env node

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

interface JsonSchema {
  type?: string;
  description?: string;
  default?: unknown;
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  items?: JsonSchema;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
}

type JsonObject = Record<string, unknown>;

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = resolve(__dirname, "..", "abylities.schema.json");

function isPlainObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function loadSchema(): JsonSchema {
  return JSON.parse(readFileSync(SCHEMA_PATH, "utf8")) as JsonSchema;
}

function validateValue(value: unknown, schema: JsonSchema, path: string): string[] {
  const errors: string[] = [];

  if (schema.type !== undefined) {
    const ok =
      (schema.type === "string" && typeof value === "string") ||
      (schema.type === "number" && typeof value === "number" && !Number.isNaN(value)) ||
      (schema.type === "integer" && typeof value === "number" && Number.isInteger(value)) ||
      (schema.type === "boolean" && typeof value === "boolean") ||
      (schema.type === "array" && Array.isArray(value)) ||
      (schema.type === "object" && isPlainObject(value)) ||
      (schema.type === "null" && value === null);

    if (!ok) {
      const actual = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
      errors.push(`${path}: expected ${schema.type}, got ${actual}`);
      return errors;
    }
  }

  if (schema.enum !== undefined) {
    const matched = schema.enum.some((opt) => JSON.stringify(opt) === JSON.stringify(value));
    if (!matched) {
      errors.push(`${path}: must be one of ${schema.enum.map((v) => JSON.stringify(v)).join(", ")}`);
    }
  }

  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push(`${path}: must be >= ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      errors.push(`${path}: must be <= ${schema.maximum}`);
    }
  }

  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${path}: length must be >= ${schema.minLength}`);
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      errors.push(`${path}: length must be <= ${schema.maxLength}`);
    }
  }

  if (Array.isArray(value) && schema.items !== undefined) {
    for (let i = 0; i < value.length; i++) {
      errors.push(...validateValue(value[i], schema.items, `${path}[${i}]`));
    }
  }

  if (isPlainObject(value)) {
    const props = schema.properties ?? {};
    if (schema.required !== undefined) {
      for (const req of schema.required) {
        if (!(req in value)) {
          errors.push(`${path}: missing required key "${req}"`);
        }
      }
    }
    for (const [key, val] of Object.entries(value)) {
      const childPath = path === "$" ? key : `${path}.${key}`;
      if (key in props) {
        errors.push(...validateValue(val, props[key], childPath));
      } else if (schema.additionalProperties === false) {
        errors.push(`${childPath}: unknown setting`);
      }
    }
  }

  return errors;
}

function loadJsonFile(filePath: string): { data: JsonObject | null; error: string | null } {
  if (!existsSync(filePath)) {
    return { data: null, error: null };
  }
  try {
    const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
    if (!isPlainObject(parsed)) {
      return { data: null, error: `${filePath}: root must be a JSON object` };
    }
    return { data: parsed, error: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { data: null, error: `${filePath}: invalid JSON (${message})` };
  }
}

function getDefaults(schema: JsonSchema): { general: JsonObject; skills: Record<string, JsonObject> } {
  const general: JsonObject = {};
  const skills: Record<string, JsonObject> = {};
  for (const [key, prop] of Object.entries(schema.properties ?? {})) {
    if (key === "$schema") continue;
    if (prop.type === "object") {
      const skillDefaults: JsonObject = {};
      for (const [sKey, sProp] of Object.entries(prop.properties ?? {})) {
        if (sProp.default !== undefined) {
          skillDefaults[sKey] = sProp.default;
        }
      }
      skills[key] = skillDefaults;
    } else if (prop.default !== undefined) {
      general[key] = prop.default;
    }
  }
  return { general, skills };
}

function splitConfig(data: JsonObject | null, schema: JsonSchema): { general: JsonObject; skills: Record<string, JsonObject> } {
  const general: JsonObject = {};
  const skills: Record<string, JsonObject> = {};
  if (!data) return { general, skills };

  const props = schema.properties ?? {};
  for (const [key, val] of Object.entries(data)) {
    if (key === "$schema") continue;
    if (props[key]?.type === "object" && isPlainObject(val)) {
      skills[key] = val;
    } else {
      general[key] = val;
    }
  }
  return { general, skills };
}

function parseFlags(args: string[]): { positional: string[]; flags: Record<string, string> } {
  const positional: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = "true";
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function getConfigPaths(flags: Record<string, string>): { userPath: string; projectPath: string } {
  const userPath =
    flags["user-config"] ??
    process.env.ABYLITIES_CONFIG ??
    join(homedir(), ".config", "abylities.json");
  const projectDir = flags["project"] ? resolve(flags["project"]) : process.cwd();
  const projectPath = join(projectDir, ".abylities.json");
  return { userPath, projectPath };
}

function validateFileOrFail(filePath: string, schema: JsonSchema): JsonObject | null {
  const { data, error } = loadJsonFile(filePath);
  if (error) {
    console.error(error);
    process.exit(1);
  }
  if (!data) return null;
  const errors = validateValue(data, schema, "$");
  if (errors.length > 0) {
    for (const e of errors) {
      console.error(`${filePath}: ${e}`);
    }
    process.exit(1);
  }
  return data;
}

function cmdRead(positional: string[], flags: Record<string, string>, schema: JsonSchema): void {
  const { userPath, projectPath } = getConfigPaths(flags);
  const userData = validateFileOrFail(userPath, schema);
  const projectData = validateFileOrFail(projectPath, schema);

  const defaults = getDefaults(schema);
  const user = splitConfig(userData, schema);
  const project = splitConfig(projectData, schema);

  const skillName = positional[0];
  if (skillName) {
    const resolved: JsonObject = {
      ...defaults.general,
      ...(defaults.skills[skillName] ?? {}),
      ...user.general,
      ...(user.skills[skillName] ?? {}),
      ...project.general,
      ...(project.skills[skillName] ?? {}),
    };
    console.log(JSON.stringify(resolved, null, 2));
    return;
  }

  const allSkills = new Set([
    ...Object.keys(defaults.skills),
    ...Object.keys(user.skills),
    ...Object.keys(project.skills),
  ]);
  const merged: JsonObject = {
    ...defaults.general,
    ...user.general,
    ...project.general,
  };
  for (const skill of allSkills) {
    const skillObj: JsonObject = {
      ...(defaults.skills[skill] ?? {}),
      ...(user.skills[skill] ?? {}),
      ...(project.skills[skill] ?? {}),
    };
    if (Object.keys(skillObj).length > 0) {
      merged[skill] = skillObj;
    }
  }
  console.log(JSON.stringify(merged, null, 2));
}

function cmdValidate(positional: string[], flags: Record<string, string>, schema: JsonSchema): void {
  const { userPath, projectPath } = getConfigPaths(flags);
  const targets =
    positional.length > 0
      ? positional.map((p) => resolve(p))
      : [userPath, projectPath].filter((p) => existsSync(p));

  if (targets.length === 0) {
    console.log("No config files found; nothing to validate.");
    return;
  }

  let hasErrors = false;
  for (const filePath of targets) {
    const { data, error } = loadJsonFile(filePath);
    if (error) {
      console.error(error);
      hasErrors = true;
      continue;
    }
    if (!data) {
      console.error(`${filePath}: file not found`);
      hasErrors = true;
      continue;
    }
    const errors = validateValue(data, schema, "$");
    if (errors.length > 0) {
      for (const e of errors) {
        console.error(`${filePath}: ${e}`);
      }
      hasErrors = true;
    }
  }

  if (hasErrors) {
    process.exit(1);
  }
  console.log(`Valid: ${targets.join(", ")}`);
}

function cmdWrite(flags: Record<string, string>, schema: JsonSchema): void {
  const scope = flags["scope"];
  if (scope !== "user" && scope !== "project") {
    console.error("Usage: config.ts write --scope <user|project> (reads JSON from stdin)");
    process.exit(1);
  }

  const raw = readFileSync(0, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Invalid JSON on stdin: ${message}`);
    process.exit(1);
  }

  if (!isPlainObject(parsed)) {
    console.error("Config root must be a JSON object");
    process.exit(1);
  }

  const errors = validateValue(parsed, schema, "$");
  if (errors.length > 0) {
    for (const e of errors) {
      console.error(e);
    }
    process.exit(1);
  }

  const { userPath, projectPath } = getConfigPaths(flags);
  const targetPath = scope === "user" ? userPath : projectPath;
  mkdirSync(dirname(targetPath), { recursive: true });
  writeFileSync(targetPath, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
  console.log(`Wrote ${targetPath}`);
}

function main(): void {
  const [command, ...rest] = process.argv.slice(2);
  const { positional, flags } = parseFlags(rest);
  const schema = loadSchema();

  switch (command) {
    case "read":
      cmdRead(positional, flags, schema);
      break;
    case "validate":
      cmdValidate(positional, flags, schema);
      break;
    case "schema":
      console.log(JSON.stringify(schema, null, 2));
      break;
    case "write":
      cmdWrite(flags, schema);
      break;
    default:
      console.error("Usage: node scripts/config.ts <read [skill] | validate [files...] | schema | write --scope <user|project>>");
      process.exit(1);
  }
}

main();
