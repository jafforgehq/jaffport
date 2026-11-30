# Contributing

Thanks for helping.

## Setup

macOS or Linux, and the Node.js version in `.nvmrc`.

```sh
npm ci
npm run check
```

## Rules

- Logic goes in `src/core` or the controller, behind injected dependencies, with a test.
- Anything that differs between operating systems goes behind `System` (`src/core/system.ts`).
- Parsers are tested against text copied from the real tool. Remove user names and paths first.
- Tests may only signal processes they started themselves.
- No runtime dependencies and no network requests without discussing it in an issue.
- `npm run check` must pass. Coverage thresholds are enforced.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/).

## Common changes

- **A framework:** add a rule in `src/core/frameworks.ts` and a row in `test/unit/detect.test.ts`.
- **A terminal, editor or agent:** add a rule in `src/core/apps.ts`.

## Safety

Changes to `src/core/actions.ts`, `src/core/protect.ts`, `src/core/restart.ts`, `src/core/command.ts` or `src/shared/ipc.ts`
can stop the wrong process or run the wrong command. Explain the reasoning in the pull request.
