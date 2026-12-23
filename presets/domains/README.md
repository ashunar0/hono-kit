# domains preset

Rules for where business logic goes (`src/domains/<noun>/`, and `src/queries/` for a search across domains), with an oxlint plugin that stops code breaking them. Not part of hono-kit and not published to npm: a project copies these files and owns them.

## Copy

```sh
cp -r presets/domains/docs presets/domains/lint <your-app>/
```

```sh
pnpm add -D oxlint-tsgolint
```

`.oxlintrc.json`:

```json
{
  "options": { "typeAware": true },
  "rules": {
    "typescript/no-floating-promises": ["error", { "checkThenables": true }],
    "domains/imports": "error",
    "domains/queries-read-only": "error"
  },
  "jsPlugins": ["./lint/domains.mjs"]
}
```

`typescript/no-floating-promises` reads types, so it needs both `oxlint-tsgolint` and `typeAware`: without `typeAware` it checks nothing and reports no error.

`AGENTS.md`:

```md
The business rules live in `src/domains/`: read [docs/domains.md](docs/domains.md) before touching them.
```

To change the rules, change them here and copy again.
