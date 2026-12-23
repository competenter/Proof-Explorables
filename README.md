# PROOF

PROOF checks whether evidence supports a claim. It has two pages:

- `/` audits a short report against its sources and shows the passage behind each verdict.
- `/explore/` lets you add and remove evidence and watch the conclusion change.

All example documents, people, products and results are fictional. The checker is rule-based and limited; both pages list what it cannot do.

## Run it

Requires Node 22.12 or later.

```bash
npm ci
npm run ui        # development server
npm run build     # static site in dist/
```

## Test it

```bash
npm run typecheck
npm test
npm run fixture   # checks the example results
npm run test:e2e  # browser tests, needs Google Chrome
```

## License

MIT. See [LICENSE](LICENSE).
