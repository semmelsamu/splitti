# Server (Laravel Rust)

The server is a Laravel for Rust app. It serves only a JSON API (no Inertia, no server-side views, no auth) and the built React app from `public/`. The rules in the `AGENTS.md` of the repository root also apply.

## Rules

- Guess nothing about Laravel for Rust. Never derive its APIs from Laravel PHP or other Rust frameworks. The `writing-laravel-rust-apps` skill finds the Markdown docs for the installed `laravel-rust` version. Load the other skills under `.agents/skills/` for their areas.
- API errors always have the form `{ "error": "<code>", "message": "<English sentence>" }` (`src/support/api_error.rs`). Unknown paths under `/api/` answer with 404 as JSON.
- `POST …/receipts`, `POST …/payments` and `POST …/scan` accept `Idempotency-Key`. The same key in the same group returns the original answer and creates nothing new.
- Migrations are Rust files in `database/migrations/`. The build compiles them into the binary. They go forward only. `cargo run -- make:migration <name>` creates one.
- No Node runs at runtime. The server delivers the built app and the `index.html` for every app path.

## Conventions

- Check sibling files before adding new code and match the application's existing patterns. Create new folders only when necessary. Organize the code by domain. Keep the factory and policy of a model in the same file as the model. Put small sets of events or listeners together, not each type in its own file.
- Keep handlers lean and resource-oriented, using standard CRUD actions (`index`, `show`, `create`, `store`, `edit`, `update`, `destroy`). When an operation does not fit those verbs, create a focused handler module for a sub-resource. Do not add custom verb functions to an existing resource.
- Write expressive, direct, idiomatic Rust. Favor clear domain names, short cohesive functions, and shallow structure over layers of indirection (no speculative repositories or abstract wrappers). Use comments sparingly. Write them only for a non-obvious *why*, never to narrate what the code does.
- Keep tests straightforward and focused on app behavior. Write HTTP feature tests (`app.get`, `app.post`, etc.) with subsystem fakes (`queue::fake`, `mail::fake`, etc.), and test jobs, listeners, and scheduled logic directly in their own test files. Check changes with real tests, not with throwaway scripts, and do not test framework behavior itself.

## Laravel CLI

The Laravel CLI is at `~/.laravel/bin/laravel`. The command `laravel` without a path may be the old Composer installer. `cargo run -- <command>` always works.
