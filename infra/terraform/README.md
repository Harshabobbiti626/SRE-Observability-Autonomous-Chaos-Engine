# Production Cloud IaC (AWS EKS + Bottlerocket + Cilium + Observability + Chaos Mesh)

Provisions a production-hardened Kubernetes cluster with:
- **Bottlerocket OS** worker nodes (Linux kernel >= 5.15 with native WireGuard & eBPF support)
- **Cilium eBPF CNI** (`kubeProxyReplacement=true`, WireGuard encryption, SPIFFE/SPIRE mTLS)
- **KMS-encrypted S3 buckets & IRSA** for Grafana Tempo and Grafana Loki
- **Full Observability & Chaos Stack** (`kube-prometheus-stack`, Tempo Distributed, Loki SimpleScalable, OTel Collector DaemonSet/Gateway, Sloth, Chaos Mesh)

## Usage

```bash
cd infra/terraform
terraform init
terraform plan -out=tfplan
terraform apply tfplan
kubectl apply -k ../kustomize/overlays/prod-cloud
```

