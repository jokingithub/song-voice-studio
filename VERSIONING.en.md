# Versioning and Releases

This document defines project versions, Git tags, changelogs, and GitHub Releases for Song Voice Studio.

## Current version

The current project baseline is `0.1.0`, recorded in the root `VERSION` file. The first formal public release uses the tag `v0.1.0`.

## Version scheme

The project follows Semantic Versioning as `MAJOR.MINOR.PATCH`.

- **MAJOR** increments for incompatible API, project format, configuration format, or major workflow changes.
- **MINOR** increments for backward-compatible features, engine capabilities, or user-visible functionality.
- **PATCH** increments for bug fixes, compatibility fixes, performance fixes, or user-visible documentation fixes.

Pre-releases use `-alpha.N`, `-beta.N`, or `-rc.N`, such as `0.2.0-rc.1`. Stable releases have no suffix.

A released version is never reused or moved. Publish a new patch release when a released version needs correction.

## Version source

`VERSION` is the single source of truth for the project release version. A release PR must check these locations together:

- `VERSION`
- `version` in `frontend/package.json`
- the API application version in `backend/app/main.py`
- version references in the README, changelog, and release notes

`info.version` in `contracts/openapi.yaml` identifies the API contract and may evolve independently. When an API change is incompatible, the release PR must explain how the contract version relates to the project release version.

## Release workflow

### 1. Prepare a release PR

Create a release branch from the latest `master`:

```bash
git switch master
git pull --ff-only origin master
git switch -c release/v0.1.0
```

The release branch must update `VERSION`, synchronize frontend and backend version fields, move the Unreleased entries in both changelogs into the target version, update documentation or migration notes, and describe new capabilities, fixes, breaking changes, and known limitations.

### 2. Run release checks

```powershell
cd frontend
pnpm install
pnpm build

cd ..
python -m compileall -q backend/desktop_server.py backend/app backend/workers
git diff --check
git status --short
```

The release PR must confirm that model weights, user audio, caches, databases, and runtime exports are not included.

### 3. Merge the release PR

Use the `release:` title prefix, such as `release: prepare v0.1.0`. The PR follows the normal review rules, enters the protected `master`, receives at least one maintainer approval, and resolves all review conversations. Squash merge is the default.

### 4. Create an immutable tag

After the PR is merged, create an annotated tag on the latest `master`:

```bash
git switch master
git pull --ff-only origin master
git tag -a v0.1.0 -m "Release v0.1.0"
git push origin v0.1.0
```

The tag must point to the merged release PR commit. Never delete, move, or reuse a released tag.

### 5. Create the GitHub Release

Create a Release from `v0.1.0` on GitHub. Use `Song Voice Studio v0.1.0` as the title, copy the Chinese and English changelog entries, describe compatibility and known limitations, and mark pre-releases with **Set as a pre-release**. Do not upload model weights, user audio, or third-party content without separate authorization.

### 6. After release

Keep a fresh `Unreleased` section at the top of both changelogs. Continue landing work through feature branches and Pull Requests into `master`.

## Patch and emergency fixes

Create a `hotfix/` branch from the latest stable tag for urgent fixes. Merge the fix through a PR, increment PATCH, and create a new tag. Never edit an already released version in place.

## Release boundaries

A release contains source code, documentation, contracts, and static resources whose licenses have been checked. Model weights, user audio, runtime data, caches, databases, and local paths are outside the default release contents.
