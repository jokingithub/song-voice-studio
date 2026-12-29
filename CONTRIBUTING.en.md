# Contributing

Thank you for helping maintain Song Voice Studio. Contributions are welcome for features, fixes, documentation, tests, and UI improvements. All changes enter `master` through Pull Requests.

## Before you start

- For new features and refactors, check module ownership and the relevant acceptance criteria. See the [coding standards](docs/project-structure.md) and [implementation plan](docs/implementation-plan.md), both in Chinese.
- Search existing Issues and Pull Requests before starting work.
- Open an Issue first for a large feature or architectural change.
- Do not commit model weights, user audio, caches, databases, exports, or machine-specific paths.
- Never publish keys, tokens, passwords, or private audio in Issues, logs, or PRs.

## Development workflow

If you do not have write access, fork the repository first:

```bash
git clone https://github.com/<your-account>/song-voice-studio.git
cd song-voice-studio
git remote add upstream https://github.com/jokingithub/song-voice-studio.git
git switch -c feat/your-change
```

If you have write access, create a branch from the latest `master`:

```bash
git clone https://github.com/jokingithub/song-voice-studio.git
cd song-voice-studio
git switch -c fix/your-change
```

Do not develop or push directly on `master`.

## Branch names

Use one of these prefixes:

- `feat/` for a feature
- `fix/` for a bug fix
- `docs/` for documentation
- `refactor/` for refactoring
- `test/` for tests
- `chore/` for tooling, dependencies, or maintenance

Use lowercase English and hyphens, such as `feat/model-catalog-filter`.

## Commit messages

Use the Conventional Commits style:

```text
<type>(<scope>): <short description>
```

Examples include `feat(frontend): add model catalog filters`, `fix(backend): preserve mix compression headroom`, and `docs: update local setup guide`. Keep each commit focused on one purpose.

## Required checks

For frontend changes, run:

```powershell
cd frontend
pnpm install
pnpm build
```

For backend changes, run:

```powershell
python -m compileall -q backend/desktop_server.py backend/app backend/workers
python -m unittest discover -s backend/tests -v
```

For every change, run:

```powershell
git diff --check
git status --short
```

If your change affects audio engines, GPU environments, model downloads, or realtime transport, describe the tested environment and any unverified paths in the PR.

## Pull Request requirements

Use a title that follows the commit type, such as `feat(frontend): add model catalog filters`. The PR description must include:

- the goal and main changes
- a linked Issue using `Fixes #123` or `Refs #123`
- validation commands and results
- screenshots or a recording for UI changes
- API, contract, database, or configuration changes
- compatibility notes, migrations, and known limitations

Before requesting review, confirm that:

- [ ] `models/downloads/`, `runtime/`, and user audio are not included
- [ ] applicable build, compile, and `git diff --check` commands have run
- [ ] documentation and OpenAPI/JSON Schema are updated
- [ ] UI changes include screenshots or a recording
- [ ] the PR has one clear topic

## Review and merge

`master` is a protected branch. Changes require a Pull Request, at least one maintainer approval, resolved review conversations, and the repository checks. Squash merge is the default, and feature branches are deleted after merge. Force-pushing to `master` is disabled.

Maintainers may request tests, documentation, screenshots, license information, or upstream attribution. A PR with incomplete validation should not be marked ready.

## Versioning and releases

The project uses Semantic Versioning and follows the [Versioning and Releases](VERSIONING.en.md) policy. Release work must update `VERSION`, both changelogs, and the frontend and backend version fields. Stable releases use an immutable `vMAJOR.MINOR.PATCH` tag and a GitHub Release.

## Contribution licensing

By submitting a PR, you confirm that you have the right to submit the material and agree that your contribution is distributed under this repository's [Learning and Research Use License](LICENSE). Third-party code, models, datasets, audio, fonts, and images must retain their original licenses and be identified in the PR.

Commercial use requires written authorization through `jokinmail@163.com` under the project license.

## Conduct

Keep technical discussions specific, respectful, and reproducible. Focus on code, documentation, and user experience. Do not attack people, publish private information, or submit malicious or unauthorized content.
