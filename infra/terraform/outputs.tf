output "eks_cluster_name" {
  description = "Provisioned EKS cluster name"
  value       = module.eks.cluster_name
}

output "eks_cluster_endpoint" {
  description = "EKS Kubernetes API endpoint"
  value       = module.eks.cluster_endpoint
}

output "tempo_s3_bucket" {
  description = "KMS-encrypted S3 bucket for Grafana Tempo traces"
  value       = aws_s3_bucket.tempo_traces.id
}

output "loki_chunks_bucket" {
  description = "KMS-encrypted S3 bucket for Grafana Loki chunks"
  value       = aws_s3_bucket.loki_chunks.id
}

