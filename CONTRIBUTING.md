# 🤝 Contributing to Itsuki AI

Thanks for your interest! This is a small, experimental project — issues, ideas, and pull requests are all very welcome.

## Before opening an issue

1. Search the [existing issues](https://github.com/zerolimites0001-web/itsuki/issues) to avoid duplicates.
2. Make sure you are on the latest `main`.
3. Reproduce the problem with as few steps as possible.

Use the templates under **New issue** — they help us understand the context quickly.

## Pull request workflow

```bash
git clone https://github.com/zerolimites0001-web/itsuki.git
cd itsuki
npm ci
git checkout -b feat/my-improvement
```

1. Keep the scope small and focused on a single topic.
2. Follow the existing code style (ESM, 2 spaces, no superfluous semicolons).
3. Run `npm run check` before submitting.
4. Describe **what** changed and **why** in the PR.

### Commit convention

We follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/):

```
feat: add model selector to the sidebar
fix: preserve partial text when streaming is interrupted
docs: update installation instructions
refactor: split tool routing
chore: bump dependencies
```

## What to avoid

- Committing `.env`, keys, chat history, or any personal data.
- Pushing `node_modules/` or build artifacts.
- Large refactors without prior discussion in an issue.

## License

By contributing, you agree that your contribution will be released under the [MIT License](LICENSE).

---

Questions? Open an issue with the **question** label — we answer with care 🌸
