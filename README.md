# mergify-config

Shared merge queue policy for orimovo repos: one Mergify config and two small
actions. Mark a pull request ready and it merges once `ci-ok` is green.

| Piece | Path | What it does |
| --- | --- | --- |
| Queue config | `.mergify.yml` | One queue rule, tested on the pull request itself, squash merge |
| `ci-ok` action | `ci-ok/` | Turns a job's `needs` into one verdict, the only required check, and holds jobs to the repo's `test-time-limit` |
| `changes` action | `changes/` | Reports whether a diff touches anything but docs and templates |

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
consumed at the `v1` tag, which moves only when a release is cut on purpose.
