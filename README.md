# mergify-config

Shared merge queue policy for orimovo repos: one Mergify config and two small
actions. Mark a pull request ready and it merges once `ci-ok` is green.

| Piece | Path | What it does |
| --- | --- | --- |
| Queue config | `.mergify.yml` | One queue rule, tested on the pull request itself, squash merge |
| `ci-ok` action | `ci-ok/` | Turns a job's `needs` into one verdict, the only required check, and holds jobs to the repo's `test-time-limit` |
| `changes` action | `changes/` | Reports whether a diff touches anything but docs and templates |
| Release workflow | `.github/workflows/release.yml`, `release/` | Releases the default branch with one click: next version, changelog, tag and GitHub release |
| KScript bump | `.github/workflows/kscript-bump.yml`, `kscript-bump/` | Opens a pull request moving a site's KScript pin to the newest release; the queue merges and deploys it once `ci-ok` is green |

## Enrol a repo

1. Add the jobs below to the repo's pull-request workflow and merge that first.
2. Add `.mergify.yml` containing `extends: mergify-config`.
3. Turn on Merge Queue and Merge Protections for the repo in the Mergify dashboard.
4. Set the repo's `merge-queue` custom property to `on`. The organization
   ruleset then requires `ci-ok` on the default branch.

```yaml
permissions:
  contents: read
  pull-requests: read

jobs:
  changes:
    runs-on: ubuntu-latest
    outputs:
      code: ${{ steps.c.outputs.code }}
    steps:
      - id: c
        uses: orimovo/mergify-config/changes@v1

  test:
    needs: changes
    if: needs.changes.outputs.code == 'true'
    # ...the repo's existing job, unchanged

  ci-ok:
    if: always()
    needs: [changes, test]
    permissions:
      actions: read   # reads this run's job times for the test-time-limit
    runs-on: ubuntu-latest
    steps:
      - uses: orimovo/mergify-config/ci-ok@v1
        with:
          needs: ${{ toJSON(needs) }}
```

## Rules for the workflow

| Rule | Why |
| --- | --- |
| The workflow has no `paths` or `paths-ignore` filter | A run that never starts leaves `ci-ok` missing, and the pull request waits forever |
| `ci-ok` lists every gating job in `needs` | A job left out cannot block a merge |
| `ci-ok` keeps `if: always()` | Without it a failed job skips `ci-ok`, and a skipped required check counts as passing |
| The workflow sets `permissions: contents: read`, and `ci-ok` sets only `actions: read` | CodeQL flags a job that leaves the token at its default permissions, and `ci-ok` needs `actions: read` to time the run's jobs |
| Heavy jobs carry `if: needs.changes.outputs.code == 'true'` | Docs-only pull requests then finish in two short jobs |

## What the actions decide

| Action | Result |
| --- | --- |
| `ci-ok` | Passes when each needed job succeeded or was skipped, and on a pull request no job in the run ran longer than the repo's `test-time-limit`. Fails on anything else |
| `changes` | `code` is `false` only when every changed file is inert. It is `true` on any other event, and whenever the diff cannot be read |

The default inert list is `**/*.md`, `docs/**`, `LICENSE`, `LICENSE.*` and the
issue and pull request template folders. A repo whose Markdown is built or
shipped passes `code-paths` to keep those files on the full run:

```yaml
      - id: c
        uses: orimovo/mergify-config/changes@v1
        with:
          code-paths: |
            content/**
```

## Branch names

`ci-ok` also fails a pull request whose branch doesn't start with a known prefix, because the release workflow
reads the prefix to pick the next version:

| Prefix | Release |
| --- | --- |
| `breaking/` | Major (minor before 1.0) |
| `feat/`, `feature/` | Minor |
| `fix/`, `bugfix/`, `hotfix/`, `perf/`, `chore/`, `docs/`, `ci/`, `build/`, `refactor/`, `test/`, `style/`, `revert/`, `deps/`, `infra/`, `release/` | Patch |

Pull requests from forks and bots, Mergify's queue drafts, and pull requests opened before 8 December 2026 14:00
UTC are not checked. A refused branch can be renamed in place (the branch menu on GitHub), which keeps the pull
request. A repo can pass its own list, or an empty one to turn the check off:

```yaml
      - uses: orimovo/mergify-config/ci-ok@v1
        with:
          needs: ${{ toJSON(needs) }}
          branch-prefixes: feat fix breaking chore docs
```

## Test time limit

Each repo's `test-time-limit` custom property is the number of minutes any one
job in a pull request's run may take. `ci-ok` reads the property and this
run's job times, and fails when a job ran longer, naming the job and its time.

- A job's time runs from when it starts on a runner to when it finishes, so
  waiting for a runner never counts.
- Only the run `ci-ok` is in is timed. Jobs in other workflows are not.
- It applies to `pull_request` and `merge_group` runs, not to pushes.
- An empty or absent property means no limit. A value that is not a number
  fails `ci-ok`, so a typo cannot switch the limit off unnoticed.
- Docs-only pull requests skip the heavy jobs, which then have no time.

A repo whose pull-request run has a job that is not a test, such as a
release build, can leave it out:

```yaml
      - uses: orimovo/mergify-config/ci-ok@v1
        with:
          needs: ${{ toJSON(needs) }}
          ignore: |
            build*
```

When a pull request makes the tests genuinely slower, raise the property in
the repo's settings (Settings, then Custom properties) rather than ignoring the
job.

## Who gets merged without a click

| Pull request | What happens when it leaves draft |
| --- | --- |
| Branch in the repo, opened by a person | Queued and merged once `ci-ok` is green |
| From a fork | Nothing. A maintainer comments `@mergifyio queue` to merge it |
| Opened by a bot (Dependabot and others) | Nothing. A maintainer comments `@mergifyio queue` to merge it |

The queue also requires `check-success=ci-ok`: a pull request that queues while `ci-ok` is pending or failing waits (or leaves the queue) instead of merging.

## Keeping pull requests up to date

When the default branch moves, `.github/workflows/update-open-prs.yml` merges it
into every open pull request that is behind, so the pull request's own CI runs
on current code. It skips drafts, conflicts (those get one comment), pull
requests already in the merge queue, forks and bots. It replaces Mergify's
`update` action, which Mergify is retiring.

A repo adopts it with `.github/workflows/update-open-prs.yml`:

```yaml
name: Keep pull requests up to date
on:
  push:
    branches: [main, master]
  workflow_dispatch:
concurrency:
  group: update-open-prs
  cancel-in-progress: true
permissions:
  contents: read
  pull-requests: write
  checks: read
jobs:
  update:
    uses: orimovo/mergify-config/.github/workflows/update-open-prs.yml@main
    secrets:
      token: ${{ secrets.PR_UPDATE_TOKEN }}
```

`PR_UPDATE_TOKEN` is an organization secret: a fine-grained token with
Contents and Pull requests read and write on the orimovo repos. A branch
updated with `GITHUB_TOKEN` starts no CI, which is the point of updating it.

## Releasing with one click

`.github/workflows/release.yml` releases the latest code on a repo's default branch, run from the Actions tab
with no inputs. It finds the last `v*` tag, reads the pull requests merged since, picks the next version and
writes the changelog from their titles.

| Change since the last tag | Version |
| --- | --- |
| A `breaking/` branch, a `breaking-change` label or a `feat!:` title | Major (minor before 1.0) |
| A `feat/` branch, a `feature` or `enhancement` label, or a `feat:` title | Minor |
| Anything else | Patch |
| The last tag is a candidate (`v1.2.0-rc.2`) | That release (`v1.2.0`) |
| Nothing | No release |

What it does next depends on where the repo keeps its version:

| Repo | A run |
| --- | --- |
| The tag is the version (`version-files` empty) | Tags the default branch and creates the GitHub release |
| A file names the version (`version-files` set) | Opens a `Release vX.Y.Z` pull request bumping it and the `changelog-file`. When it merges, the version change is tagged |
| A file already names a version with no tag | Tags and releases that version |

The tag is tagged by the repo's own tagger where it has one, or by this workflow when the caller also runs on a
push that changes a version file. Set `publish: false` where the workflow the tag starts creates the GitHub
release itself, so the two don't race.

FlowIDE and KScript opt into `direct-release: true` for Cut release. Deploy the shared action and reusable
workflow first, then enable the callers and their Mergify exclusions. The shared `PR_UPDATE_TOKEN` must be
allowed to merge past the required checks and trigger the tag workflow. A refused merge fails the run.

Only a generated `release/vX.Y.Z` PR with the exact expected `pubspec.yaml` or `VERSION` bump qualifies.
The branch commit skips CI. The squash commit runs the usual tagger. A new cut closes older generated PRs.
KScript's existing Merge last job resumes a waiting release after other work clears. Keep its signed PR
comment in the description and its commit intact. If the token rotates or the version file changes while
waiting, close the stale PR and run Cut release again.

A repo adopts it with `.github/workflows/cut-release.yml`:

```yaml
name: Cut release
on:
  workflow_dispatch:
    inputs:
      dry-run:
        description: Only show what would be released
        type: boolean
        default: false
  # Only with version-files and no tagger of the repo's own: tags the version a release pull request merged.
  push:
    branches: [main]
    paths: [package.json]
concurrency:
  group: cut-release
  cancel-in-progress: false
permissions:
  contents: write
  pull-requests: write
jobs:
  release:
    uses: orimovo/mergify-config/.github/workflows/release.yml@main
    with:
      version-files: package.json
      changelog-file: CHANGELOG.md
      dry-run: ${{ inputs.dry-run == true }}
    secrets:
      token: ${{ secrets.PR_UPDATE_TOKEN }}
```

`version-files` takes one path per line. `package.json` (and a `package-lock.json` beside it), `pubspec.yaml`
(whose `+build` number goes up by one), `pyproject.toml`, `Cargo.toml` and `VERSION` are known by name. Any other
file takes a pattern whose first group is the version:

```yaml
      version-files: |
        app/lib/ui/whats_new_screen.dart :: ^const appVersion = '([^']+)';
```

`labels` puts labels on the release pull request, for a repo whose full CI runs only on a labelled one.

The tag and the pull request are pushed with `PR_UPDATE_TOKEN`, because a tag `GITHUB_TOKEN` pushes starts no
workflows and a pull request it opens gets no CI. The release pull request is opened as that token's owner, so it
merges through the queue like any other.

## Overriding the queue rule

Mergify merges rules by name and the local one wins, so a repo that needs
batching or another merge method redeclares `default` in full:

```yaml
extends: mergify-config
queue_rules:
  - name: default
    queue_conditions:
      - base~=^(main|master)$
      - -draft
      - -conflict
      - label!=do-not-merge
    merge_method: squash
    batch_size: 5
    batch_max_wait_time: 10 seconds
```

## Changing this repo

A change to `.mergify.yml` reaches every enrolled repo. The actions are
consumed at the `v1` tag, which `.github/workflows/move-v1.yml` moves to main after every merge, so a
change reaches the repos as soon as it merges.
