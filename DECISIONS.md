# Engineering Decisions

## Workspace and tooling

- Use pnpm workspaces with a single lockfile. Each application owns its runtime and dependencies.
- Pin Node.js 24.13.0 and pnpm 12.15.0. Use Node's native TypeScript execution, strict compiler checks, and a small ESLint and Prettier setup. The build also emits JavaScript.
- Use Express 5 for routing and JSON parsing, and Node's test runner and fetch for HTTP tests. Pass the clock, simulator, and ledger as ordinary dependencies. This keeps setup and review quick for two routes.
