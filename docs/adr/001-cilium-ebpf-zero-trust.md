# ADR-001: Cilium eBPF CNI with Hubble & SPIFFE/SPIRE Zero-Trust Identity

- **Status**: Accepted
- **Date**: 2026-11-12

## Context
Traditional Kubernetes `iptables` kube-proxy routing incurs O(N) rule traversal overhead under high service counts and lacks native L7/identity-aware telemetry. Furthermore, IP-based `NetworkPolicy` breaks in ephemeral pod environments.

## Decision
Deploy **Cilium** with `kubeProxyReplacement: true` and **Hubble** enabled across both local (`infra/cilium/values-local.yaml`) and production (`infra/cilium/values-prod.yaml`) profiles. Production adds kernel-level **WireGuard** node-to-node encryption and **SPIFFE/SPIRE** cryptographic workload identity. Default-deny baseline policies (`infra/cilium/network-policies/default-deny.yaml`) are paired with explicit L3/L4/L7 `CiliumNetworkPolicy` allowlists.

## Consequences
- **Pros**: Eliminates `kube-proxy` iptables bottleneck; provides zero-sidecar L7 HTTP visibility and packet drop metrics (`hubble_drop_total`) in Prometheus; enforces cryptographic service identity.
- **Cons**: Production WireGuard requires Linux kernel >= 5.10 (Bottlerocket/AL2023/Ubuntu 22.04+) and explicit `k8sServiceHost` bootstrap values.
- **Alternatives Considered**: Calico + Istio ambient/sidecar mesh (rejected to avoid per-pod sidecar memory/CPU overhead).

