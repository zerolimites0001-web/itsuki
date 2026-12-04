# 🔒 Security policy

## Scope

Itsuki AI is designed for **local use**. It does not include user authentication and must not be exposed directly to the internet.

## Supported versions

| Version | Supported |
|---|---|
| `main` (1.x) | ✅ |
| older versions | ❌ |

## Reporting a vulnerability

**Please do not open a public issue for security problems.**

- Use GitHub's [Private Vulnerability Reporting](https://github.com/zerolimites0001-web/itsuki/security/advisories/new), or
- Email the maintainer with:
  - a description of the issue;
  - reproduction steps (a PoC if possible);
  - the estimated impact;
  - the affected version/commit.

You can expect an acknowledgement within **72 hours**, along with a fix plan.

## Safe operating practices

- Run it only on `localhost` or on a trusted network.
- Never commit a filled `.env` file.
- Treat API keys as passwords and revoke them if they leak.
- Keep Node.js and dependencies up to date (`npm audit`).
- Attachments and chat history live on disk: take care of backups and folder permissions.

Thank you for helping keep the project safe 💜
