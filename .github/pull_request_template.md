## Summary
<!-- Briefly describe what this PR changes and why. -->

Closes #

## Change Type
- [ ] Feature (`feat`)
- [ ] Bug fix (`fix`)
- [ ] Observability / SLOs (`obs`)
- [ ] Chaos experiment / Guardrails (`chaos`)
- [ ] CI / Tooling / Docs (`ci` / `docs`)

## Verification Checklist
- [ ] `npm run typecheck` passes with 0 errors
- [ ] `npm test` (unit + live HTTP mesh integration tests) passes
- [ ] `npm run validate:manifests` passes across all YAML/JSON resources
- [ ] `npm run sim:chaos` confirms circuit breaker trips `OPEN` and recovers `CLOSED`
- [ ] Sloth SLO queries retain `[{{.window}}]` template variables
- [ ] Cilium zero-trust policies scoped with least privilege

## Risk & Blast Radius
<!-- Describe any potential SLO, network policy, or chaos blast-radius impact. -->

