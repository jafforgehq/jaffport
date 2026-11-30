import { dirname, resolve } from 'node:path';
import type { Project } from '../shared/types';
import { basename } from './command';
import type { Files } from './files';

const MARKERS = [
  'package.json',
  'Gemfile',
  'Cargo.toml',
  'go.mod',
  'pyproject.toml',
  'requirements.txt',
  'manage.py',
  'composer.json',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
  'mix.exs',
  'deno.json',
  'pubspec.yaml',
  'Procfile',
  'docker-compose.yml',
  'compose.yaml',
  '.git',
];

/** Installed software, not somebody's project. */
const SYSTEM_PREFIXES = ['/usr/', '/System/', '/Library/', '/Applications/', '/opt/', '/bin/'];

export interface DetectedProject {
  project: Project;
  dependencies: string[];
}

function parsePackage(text: string | undefined): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text ?? '{}');
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function gitBranch(root: string, home: string, files: Files): string | undefined {
  for (let dir = root; dir !== '/' && dir !== home; dir = dirname(dir)) {
    const dotGit = `${dir}/.git`;
    if (!files.exists(dotGit)) continue;
    // Worktrees and submodules use a `.git` file pointing at the real directory.
    const pointer = /^gitdir: (.+)$/m.exec(files.read(dotGit) ?? '')?.[1];
    const gitDir = pointer ? resolve(dir, pointer.trim()) : dotGit;
    const head = files.read(`${gitDir}/HEAD`)?.trim();
    if (!head) return undefined;
    return /^ref: refs\/heads\/(.+)$/.exec(head)?.[1] ?? head.slice(0, 7);
  }
  return undefined;
}

/**
 * Walks up from the working directory to the nearest project marker. When the
 * working directory says nothing (`/` or home), the script path in the command
 * is used instead.
 */
export function findProject(
  input: { cwd: string | undefined; argv: readonly string[]; home: string },
  files: Files,
): DetectedProject | undefined {
  const { cwd, argv, home } = input;
  const starts: string[] = [];
  if (cwd && cwd !== '/' && cwd !== home) starts.push(cwd);
  else {
    for (const arg of argv.slice(1)) {
      if (!arg.startsWith('/') || SYSTEM_PREFIXES.some((p) => arg.startsWith(p))) continue;
      const [outside = ''] = arg.split('/node_modules/');
      if (files.exists(outside)) starts.push(outside === arg ? dirname(arg) : outside);
    }
  }

  for (const start of starts) {
    for (let root = start; root !== '/' && root !== home; root = dirname(root)) {
      if (!MARKERS.some((marker) => files.exists(`${root}/${marker}`))) continue;
      const manifest = parsePackage(files.read(`${root}/package.json`));
      const name = typeof manifest.name === 'string' && manifest.name;
      const branch = gitBranch(root, home, files);
      const dependencies = ['dependencies', 'devDependencies'].flatMap((key) =>
        Object.keys((manifest[key] ?? {}) as object),
      );
      return {
        project: { name: name || basename(root), root, ...(branch ? { branch } : {}) },
        dependencies,
      };
    }
  }
  return undefined;
}
