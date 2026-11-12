variable "aws_region" {
  description = "AWS region for the production EKS + observability cluster"
  type        = string
  default     = "us-east-1"
}

variable "environment" {
  description = "Deployment environment label"
  type        = string
  default     = "production"
}

variable "cluster_name" {
  description = "EKS cluster name"
  type        = string
  default     = "sre-chaos-prod"
}

variable "kubernetes_version" {
  description = "EKS Kubernetes control plane version"
  type        = string
  default     = "1.31"
}

variable "node_instance_types" {
  description = "EC2 instance types for Bottlerocket worker nodes"
  type        = list(string)
  default     = ["m6i.large"]
}

variable "node_desired_size" {
  description = "Desired number of Bottlerocket worker nodes"
  type        = number
  default     = 3
}

variable "cilium_version" {
  description = "Cilium Helm chart version"
  type        = string
  default     = "1.18.0"
}

