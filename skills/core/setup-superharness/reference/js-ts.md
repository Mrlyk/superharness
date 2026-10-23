# JavaScript / TypeScript Detection Reference

Load this reference when the project has a `package.json` file.

## Manifest Files

| File | What to extract |
|------|----------------|
| `package.json` | Framework (dependencies/devDependencies), scripts, package manager (infer from lockfile) |
| `tsconfig.json` / `jsconfig.json` | Language settings, path aliases, module system, strict mode |
| Build config (`vite.config.*`, `next.config.*`, `webpack.config.*`, `rollup.config.*`) | Build tooling, plugins, environment setup |
| Lint/format config (`.eslintrc*`, `biome.json`, `.prettierrc*`) | Linting and formatting conventions |
| Entry points (`src/index.*`, `src/main.*`, `src/app.*`, `app/page.*`, `app/layout.*`) | App structure, routing patterns |
| Test files (`*.test.*`, `*.spec.*`, `__tests__/`) | Testing framework, test patterns, coverage config |
| `Dockerfile` / `docker-compose.yml` | Deployment patterns |

## Package Manager Detection

| Lockfile present | Package manager |
|-----------------|----------------|
| `pnpm-lock.yaml` | pnpm |
| `yarn.lock` | yarn |
| `bun.lockb` / `bun.lock` | bun |
| `package-lock.json` | npm |

## Framework Detection Signatures

| Dependency | Framework |
|-----------|-----------|
| `react` + `next` | Next.js (check `app/` dir for App Router vs `pages/` for Pages Router) |
| `react` (no next) | React SPA (check for vite / CRA / remix) |
| `ice`, `ice.js`, `@ice/*` | Ice application (check version and module conventions) |
| `umi`, `@umijs/*`, `dva` | Umi application (check model/DVA and request wrappers) |
| `rax`, `rax-app`, `@rax-app/*` | Rax application (check runtime and cross-end conventions) |
| `vue` | Vue.js (check for `nuxt` dependency) |
| `svelte` + `@sveltejs/kit` | SvelteKit |
| `svelte` (no kit) | Svelte SPA |
| `@angular/core` | Angular |
| `express` / `fastify` / `hono` / `koa` | Node.js backend |
| `@nestjs/core` | NestJS |
| `electron` | Electron desktop app |
| `react-native` | React Native mobile app |

## Detection Dimensions

Identify these aspects of the project:

- **Tech stack**: framework, language (TS or JS), Node version (from `.nvmrc` / `engines`), package manager
- **State management**: zustand / redux (@reduxjs/toolkit) / pinia / mobx / jotai / valtio / React context
- **Testing**: vitest / jest / @testing-library/* / playwright / cypress, test file naming pattern
- **API style**: RESTful / GraphQL (apollo/urql) / tRPC, route conventions
- **Code organization**: feature-based modules / layered architecture / barrel exports (`index.ts` re-exports), `src/` vs `app/` structure
- **Styling**: Tailwind CSS / CSS Modules / styled-components / emotion / SCSS / vanilla-extract
- **Error handling**: error boundary patterns, try-catch conventions, global error handlers
- **Import/export**: ESM / CJS, path alias usage (`@/` or `~/` prefix), barrel files

## Module Convention Evidence

Framework detection is only the first boundary. A repository can contain several generations whose patterns must remain separate. For each changed or actively maintained module, record:

| Evidence | What to capture |
|------|----------------|
| **Golden Files** | 1-3 real files whose current callers prove the module's preferred request wrapper, state library, error handling and file anatomy |
| **适用边界** | Exact package, app, directory, route family or framework/version where the example applies |
| **反例** | A nearby legacy, deprecated, cross-end or known-defective pattern that must not be copied; cite its path and reason |

Use Git history and call sites to distinguish a representative pattern from an abandoned experiment. Do not mechanically merge these common frontend families:

- **Ice**: determine whether the target module uses Ice runtime conventions, React local state, a model layer, or project request utilities.
- **Umi**: check Umi version, DVA/model use, effects/reducers and the module's request wrapper before proposing hooks or state changes.
- **Rax**: preserve Rax runtime and cross-end constraints; do not replace it with React conventions because JSX looks similar.
- **React**: local state, Context, Redux, MobX, Zustand and Immer have different legal update forms. Record the actual state library and caller pattern.
- **Vue2/Vuex**: record component options, mutations/actions, request wrapper and error path; React Hook and immutable-local-state rules do not apply.

For each boundary, explicitly sample **请求封装**, **状态库** and **错误处理**. Store accepted findings under the relevant existing `.superharness/spec/` guide/component section so implementation and review consume one source.

## Example Output

> - 语言/框架: TypeScript + React 18 + Next.js 14 (App Router)
> - 包管理: pnpm
> - 状态管理: zustand, store 文件在 src/stores/
> - 测试: vitest + @testing-library/react, 测试文件与源码同目录
> - 样式: Tailwind CSS v3
> - API: RESTful, route handlers 在 app/api/ 下
> - 代码组织: 按功能模块划分 (src/features/)
> - 代码质量: ESLint + Prettier, 路径别名 @/ -> src/
