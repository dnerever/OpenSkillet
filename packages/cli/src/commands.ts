import { diffRecipes, describeChange } from '@openskillet/core';
import { parseRecipe, safeParseRecipe } from '@openskillet/format';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export type CliIO = {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  fetch: typeof fetch;
  readFile: (path: string) => Promise<string>;
};

const defaultIO: CliIO = {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  fetch,
  readFile: (path) => readFile(path, 'utf8'),
};

export async function runCli(args: string[], io: CliIO = defaultIO): Promise<number> {
  const [command, ...rest] = args;
  if (command === 'get' && rest.length === 1) return getRecipe(rest[0]!, io);
  if (command === 'lint' && rest.length === 1) return lintRecipe(rest[0]!, io);
  if (command === 'diff' && rest.length === 2) return diffRecipeFiles(rest[0]!, rest[1]!, io);

  io.stderr(
    'Usage:\n  openrecipe get @handle/slug\n  openrecipe lint file.md\n  openrecipe diff a.md b.md\n',
  );
  return 2;
}

export async function getRecipe(address: string, io: CliIO = defaultIO): Promise<number> {
  const parsed = parseRecipeAddress(address);
  if (!parsed) {
    io.stderr(`Invalid recipe address "${address}". Expected @handle/slug.\n`);
    return 2;
  }

  const baseUrl = process.env.OPENRECIPE_API_URL ?? 'https://openskillet.com';
  let url: URL;
  try {
    url = new URL(
      `/api/recipes/${encodeURIComponent(parsed.handle)}/${encodeURIComponent(parsed.slug)}/raw`,
      baseUrl,
    );
  } catch {
    io.stderr(`Invalid OPENRECIPE_API_URL "${baseUrl}".\n`);
    return 2;
  }

  let response: Response;
  try {
    response = await io.fetch(url);
  } catch (error) {
    io.stderr(`Could not fetch ${address}: ${errorMessage(error)}\n`);
    return 1;
  }
  if (!response.ok) {
    io.stderr(`Could not fetch ${address}: server returned HTTP ${response.status}.\n`);
    return 1;
  }

  io.stdout(await response.text());
  return 0;
}

export async function lintRecipe(path: string, io: CliIO = defaultIO): Promise<number> {
  const text = await readRecipeFile(path, io);
  if (text === null) return 1;

  const result = safeParseRecipe(text);
  if (!result.ok) {
    for (const issue of result.issues) {
      const location = issue.position ? `${issue.position.line}:${issue.position.column}: ` : '';
      io.stderr(`${path}:${location}${issue.path ? `${issue.path}: ` : ''}${issue.message}\n`);
    }
    return 1;
  }

  io.stdout(`Valid recipe: ${result.doc.frontmatter.title}\n`);
  return 0;
}

export async function diffRecipeFiles(
  beforePath: string,
  afterPath: string,
  io: CliIO = defaultIO,
): Promise<number> {
  const beforeText = await readRecipeFile(beforePath, io);
  const afterText = await readRecipeFile(afterPath, io);
  if (beforeText === null || afterText === null) return 1;

  const before = safeParseRecipe(beforeText);
  const after = safeParseRecipe(afterText);
  let invalid = false;
  for (const [path, result] of [
    [beforePath, before],
    [afterPath, after],
  ] as const) {
    if (result.ok) continue;
    invalid = true;
    for (const issue of result.issues) {
      const location = issue.position ? `${issue.position.line}:${issue.position.column}: ` : '';
      io.stderr(`${path}:${location}${issue.path ? `${issue.path}: ` : ''}${issue.message}\n`);
    }
  }
  if (invalid) return 1;

  const changes = diffRecipes(parseRecipe(beforeText), parseRecipe(afterText));
  if (changes.length === 0) {
    io.stdout('No semantic changes.\n');
    return 0;
  }
  for (const change of changes) io.stdout(`- ${describeChange(change)}\n`);
  return 0;
}

async function readRecipeFile(path: string, io: CliIO): Promise<string | null> {
  try {
    return await io.readFile(resolve(process.env.INIT_CWD ?? process.cwd(), path));
  } catch (error) {
    io.stderr(`Could not read ${path}: ${errorMessage(error)}\n`);
    return null;
  }
}

function parseRecipeAddress(address: string): { handle: string; slug: string } | null {
  const match = /^@([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)$/i.exec(address);
  if (!match) return null;
  return { handle: match[1]!.toLowerCase(), slug: match[2]!.toLowerCase() };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
