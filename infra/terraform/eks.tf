# Production EKS Cluster with Bottlerocket OS worker nodes.
# Bottlerocket provides a modern Linux kernel with built-in WireGuard + eBPF support
# required by Cilium transparent encryption and kubeProxyReplacement=true.

module "eks" {
  source  = "terraform-aws-modules/eks/aws"
  version = "~> 20.26"

  cluster_name    = var.cluster_name
  cluster_version = var.kubernetes_version

  vpc_id     = module.vpc.vpc_id
  subnet_ids = module.vpc.private_subnets

  cluster_endpoint_public_access           = true
  enable_cluster_creator_admin_permissions = true

  # Disable aws-vpc-cni & kube-proxy bootstrap conflicts so Cilium owns the eBPF datapath.
  cluster_addons = {
    coredns = {
      most_recent = true
    }
  }

  eks_managed_node_groups = {
    bottlerocket_sre = {
      name           = "bottlerocket-sre"
      ami_type       = "BOTTLEROCKET_x86_64"
      instance_types = var.node_instance_types

      min_size     = 3
      max_size     = 9
      desired_size = var.node_desired_size

      # Taint nodes until Cilium eBPF CNI initializes pod networking
      taints = {
        cilium_uninitialized = {
          key    = "node.cilium.io/agent-not-ready"
          value  = "true"
          effect = "NO_EXECUTE"
        }
      }
    }
  }
}

provider "kubernetes" {
  host                   = module.eks.cluster_endpoint
  cluster_ca_certificate = base64decode(module.eks.cluster_certificate_authority_data)

  exec {
    api_version = "client.authentication.k8s.io/v1beta1"
    command     = "aws"
    args        = ["eks", "get-token", "--cluster-name", module.eks.cluster_name]
  }
}

provider "helm" {
  kubernetes {
    host                   = module.eks.cluster_endpoint
    cluster_ca_certificate = base64decode(module.eks.cluster_certificate_authority_data)

    exec {
      api_version = "client.authentication.k8s.io/v1beta1"
      command     = "aws"
      args        = ["eks", "get-token", "--cluster-name", module.eks.cluster_name]
    }
  }
}

