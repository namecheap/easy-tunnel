# Security Policy

## Supported versions

| version | supported |
| ------- | --------- |
| 4.x     | yes       |
| < 4.0   | no        |

Security fixes go into the latest published version of `@namecheap/easy-tunnel`. Version 4 needs Node.js 20.19.0 or later.

## How the project is protected

- Dependabot alerts, Dependabot security updates and weekly version updates. Patch and minor updates merge only when CI passes; major updates need a review by a person.
- GitHub Actions are pinned to commit SHAs, the workflows are checked with actionlint, and the publish job runs only for a published release. Only repository admins can create the `v*` release tags.
- The workflow token is read-only unless a job asks for more. Event values reach scripts only through environment variables, and CI downloads no package outside a lockfile or an exact version.
- CodeQL code scanning on every pull request, and secret scanning with push protection, generic secret patterns and validity checks.
- npm releases are published from GitHub Actions with npm trusted publishing and carry a signed provenance statement. Check one with `npm audit signatures`.

## Reporting a vulnerability

Do not open a public issue for a security problem.

Report it privately through GitHub: open the
[Security tab](https://github.com/namecheap/easy-tunnel/security/advisories/new)
of this repository and select **Report a vulnerability**.

Include the affected version, the steps to reproduce and the impact you expect.
We confirm the report, keep you informed about the fix and credit you in the
advisory unless you ask us not to.
