#!/usr/bin/env node

// Prepares a release: bumps the version everywhere and adds a CHANGELOG.md entry built from the
// Conventional Commit subjects since the latest version tag. The release workflow runs it.
//
//   node scripts/release.mjs --version v0.2.0 [--notes-file notes.md]
//   node scripts/release.mjs --print-notes --version v0.2.0

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const path = (file) => resolve(root, file);
const changelogPath = path("CHANGELOG.md");

const args = new Map();
for (let index = 2; index < process.argv.length; index += 1) {
  const argument = process.argv[index];
  if (!argument.startsWith("--")) {
    throw new Error(`Unexpected argument: ${argument}`);
  }
  const key = argument.slice(2);
  const value = process.argv[index + 1];
  if (value && !value.startsWith("--")) {
    args.set(key, value);
    index += 1;
  } else {
    args.set(key, true);
  }
}

function git(...gitArgs) {
  return execFileSync("git", gitArgs, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function releaseVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(value ?? "");
  if (!match) {
    throw new Error("Version must use the form vMAJOR.MINOR.PATCH.");
  }
  return `v${match[1]}.${match[2]}.${match[3]}`;
}

function latestTag() {
  try {
    return git("describe", "--tags", "--match", "v[0-9]*", "--abbrev=0", "HEAD");
  } catch {
    return "";
  }
}

function commitSubjects() {
  const tag = latestTag();
  const range = tag ? `${tag}..HEAD` : "HEAD";
  const output = git("log", range, "--no-merges", "--pretty=format:%s");
  return output
    .split("\n")
    .filter(Boolean)
    // Release commits and the repository bootstrap are not changes worth announcing.
    .filter((subject) => !/^chore: prepare release /i.test(subject) && !/^initial commit$/i.test(subject));
}

function sectionFor(subject) {
  const match = /^(feat|fix|perf|refactor|docs|test|ci|build|chore)(?:\(([^)]+)\))?!?:\s*(.+)$/i.exec(subject);
  if (!match) {
    return { name: "Changed", text: subject };
  }

  const sectionByType = {
    feat: "Added",
    fix: "Fixed",
    perf: "Changed",
    refactor: "Changed",
    docs: "Changed",
    test: "Changed",
    ci: "Changed",
    build: "Changed",
    chore: "Changed",
  };
  const scope = match[2] ? `**${match[2]}**: ` : "";
  return { name: sectionByType[match[1].toLowerCase()], text: `${scope}${match[3]}` };
}

function createReleaseSection(version, date, subjects) {
  const sections = new Map([
    ["Added", []],
    ["Changed", []],
    ["Fixed", []],
  ]);

  for (const subject of subjects) {
    const section = sectionFor(subject);
    sections.get(section.name).push(`- ${section.text}`);
  }

  const body = [...sections.entries()]
    .filter(([, entries]) => entries.length > 0)
    .map(([name, entries]) => `### ${name}\n${entries.join("\n")}`)
    .join("\n\n");

  return `## [${version.slice(1)}] - ${date}\n\n${body || "### Added\n- Initial release."}\n`;
}

function currentVersion() {
  return releaseVersion(JSON.parse(readFileSync(path("package.json"), "utf8")).version);
}

function replaceOnce(file, pattern, replacement) {
  const content = readFileSync(path(file), "utf8");
  if (!pattern.test(content)) {
    throw new Error(`Could not find the version in ${file}.`);
  }
  writeFileSync(path(file), content.replace(pattern, replacement));
}

/** The version lives in the npm package, the Rust crate (and its lock file) and the Tauri config. */
function updateVersions(version) {
  const plain = version.slice(1);

  const packageJson = JSON.parse(readFileSync(path("package.json"), "utf8"));
  const packageLock = JSON.parse(readFileSync(path("package-lock.json"), "utf8"));
  packageJson.version = plain;
  packageLock.version = plain;
  if (packageLock.packages?.[""]) {
    packageLock.packages[""].version = plain;
  }
  writeFileSync(path("package.json"), `${JSON.stringify(packageJson, null, 2)}\n`);
  writeFileSync(path("package-lock.json"), `${JSON.stringify(packageLock, null, 2)}\n`);

  const tauriConf = JSON.parse(readFileSync(path("src-tauri/tauri.conf.json"), "utf8"));
  tauriConf.version = plain;
  writeFileSync(path("src-tauri/tauri.conf.json"), `${JSON.stringify(tauriConf, null, 2)}\n`);

  replaceOnce("src-tauri/Cargo.toml", /^version = ".*"$/m, `version = "${plain}"`);
  replaceOnce("src-tauri/Cargo.lock", /(name = "braid"\nversion = )".*"/, `$1"${plain}"`);
}

function updateChangelog(version, section) {
  const changelog = readFileSync(changelogPath, "utf8");
  if (!changelog.startsWith("# Changelog\n")) {
    throw new Error("CHANGELOG.md does not start with the expected header.");
  }
  if (changelog.includes(`## [${version.slice(1)}]`)) {
    throw new Error(`CHANGELOG.md already contains version ${version}.`);
  }

  // Newest first: before the previous release, or at the end for the very first one.
  const firstRelease = changelog.indexOf("\n## [");
  const insertAt = firstRelease < 0 ? changelog.length : firstRelease + 1;
  const head = changelog.slice(0, insertAt).replace(/\n*$/, "\n\n");
  writeFileSync(changelogPath, `${head}${section}${firstRelease < 0 ? "" : `\n${changelog.slice(insertAt)}`}`);
}

function notesFor(version) {
  const changelog = readFileSync(changelogPath, "utf8");
  const escaped = version.slice(1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`## \\[${escaped}\\][\\s\\S]*?(?=\\n## \\[|$)`).exec(changelog);
  if (!match) {
    throw new Error(`Could not find release notes for ${version}.`);
  }
  return match[0].trim();
}

if (args.has("print-notes")) {
  process.stdout.write(`${notesFor(releaseVersion(args.get("version")))}\n`);
  process.exit(0);
}

const version = releaseVersion(args.get("version"));
if (git("tag", "--list", version)) {
  throw new Error(`Tag ${version} already exists.`);
}

const current = currentVersion();
const numeric = (value) => value.slice(1).split(".").map(Number);
const [next, previous] = [numeric(version), numeric(current)];
const isGreater = next.some((part, index) => next.slice(0, index).every((p, i) => p === previous[i]) && part > previous[index]);
if (!isGreater) {
  throw new Error(`Version ${version} must be greater than the current package version ${current}.`);
}

const subjects = commitSubjects();
const section = createReleaseSection(version, new Date().toISOString().slice(0, 10), subjects);
updateVersions(version);
updateChangelog(version, section);

const notesFile = args.get("notes-file");
if (notesFile) {
  writeFileSync(notesFile, `${section.trim()}\n`);
}

process.stdout.write(`Prepared release ${version} from ${subjects.length} commit(s).\n`);
