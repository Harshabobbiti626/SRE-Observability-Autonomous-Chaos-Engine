data "aws_caller_identity" "current" {}

resource "aws_kms_key" "observability" {
  description             = "KMS key for Grafana Tempo and Loki S3 object storage"
  deletion_window_in_days = 14
  enable_key_rotation     = true
}

resource "aws_s3_bucket" "tempo_traces" {
  bucket = "${var.cluster_name}-tempo-traces-${data.aws_caller_identity.current.account_id}"
}

resource "aws_s3_bucket_server_side_encryption_configuration" "tempo_traces" {
  bucket = aws_s3_bucket.tempo_traces.id
  rule {
    apply_server_side_encryption_by_default {
      kms_master_key_id = aws_kms_key.observability.arn
      sse_algorithm     = "aws:kms"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "tempo_traces" {
  bucket                  = aws_s3_bucket.tempo_traces.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket" "loki_chunks" {
  bucket = "${var.cluster_name}-loki-chunks-${data.aws_caller_identity.current.account_id}"
}

resource "aws_s3_bucket_server_side_encryption_configuration" "loki_chunks" {
  bucket = aws_s3_bucket.loki_chunks.id
  rule {
    apply_server_side_encryption_by_default {
      kms_master_key_id = aws_kms_key.observability.arn
      sse_algorithm     = "aws:kms"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "loki_chunks" {
  bucket                  = aws_s3_bucket.loki_chunks.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket" "loki_ruler" {
  bucket = "${var.cluster_name}-loki-ruler-${data.aws_caller_identity.current.account_id}"
}

resource "aws_s3_bucket_public_access_block" "loki_ruler" {
  bucket                  = aws_s3_bucket.loki_ruler.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# Least-privilege IRSA role for Tempo & Loki S3 object persistence
data "aws_iam_policy_document" "observability_s3" {
  statement {
    actions = [
      "s3:ListBucket",
      "s3:GetObject",
      "s3:PutObject",
      "s3:DeleteObject",
    ]
    resources = [
      aws_s3_bucket.tempo_traces.arn,
      "${aws_s3_bucket.tempo_traces.arn}/*",
      aws_s3_bucket.loki_chunks.arn,
      "${aws_s3_bucket.loki_chunks.arn}/*",
      aws_s3_bucket.loki_ruler.arn,
      "${aws_s3_bucket.loki_ruler.arn}/*",
    ]
  }

  statement {
    actions   = ["kms:Decrypt", "kms:GenerateDataKey"]
    resources = [aws_kms_key.observability.arn]
  }
}

resource "aws_iam_policy" "observability_s3" {
  name   = "${var.cluster_name}-observability-s3"
  policy = data.aws_iam_policy_document.observability_s3.json
}

module "tempo_irsa" {
  source  = "terraform-aws-modules/iam/aws//modules/iam-role-for-service-accounts-eks"
  version = "~> 5.44"

  role_name = "${var.cluster_name}-tempo-irsa"
  oidc_providers = {
    eks = {
      provider_arn               = module.eks.oidc_provider_arn
      namespace_service_accounts = ["observability:tempo"]
    }
  }
  role_policy_arns = {
    s3 = aws_iam_policy.observability_s3.arn
  }
}

module "loki_irsa" {
  source  = "terraform-aws-modules/iam/aws//modules/iam-role-for-service-accounts-eks"
  version = "~> 5.44"

  role_name = "${var.cluster_name}-loki-irsa"
  oidc_providers = {
    eks = {
      provider_arn               = module.eks.oidc_provider_arn
      namespace_service_accounts = ["observability:loki"]
    }
  }
  role_policy_arns = {
    s3 = aws_iam_policy.observability_s3.arn
  }
}

