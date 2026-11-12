import fs from "node:fs";
import https from "node:https";

export interface NetworkDelaySpec {
  name: string;
  namespace: string;
  targetNamespace: string;
  targetAppLabel: string;
  latency: string;
  jitter: string;
  durationSec: number;
}

export interface ChaosExperimentController {
  applyNetworkDelay(spec: NetworkDelaySpec): Promise<void>;
  deleteNetworkDelay(namespace: string, name: string): Promise<void>;
}

/**
 * Interacts directly with the Kubernetes Custom Resource API for Chaos Mesh
 * (`chaos-mesh.org/v1alpha1/networkchaos`) using in-cluster ServiceAccount credentials.
 */
export class KubeChaosMeshController implements ChaosExperimentController {
  private readonly apiServer: string;
  private readonly token: string;
  private readonly ca: Buffer | undefined;

  constructor(options?: { apiServer?: string; tokenPath?: string; caPath?: string }) {
    const host = process.env.KUBERNETES_SERVICE_HOST ?? "kubernetes.default.svc";
    const port = process.env.KUBERNETES_SERVICE_PORT ?? "443";
    this.apiServer = options?.apiServer ?? `https://${host}:${port}`;

    const tokenPath = options?.tokenPath ?? "/var/run/secrets/kubernetes.io/serviceaccount/token";
    const caPath = options?.caPath ?? "/var/run/secrets/kubernetes.io/serviceaccount/ca.crt";

    this.token = fs.existsSync(tokenPath) ? fs.readFileSync(tokenPath, "utf-8").trim() : "";
    this.ca = fs.existsSync(caPath) ? fs.readFileSync(caPath) : undefined;
  }

  async applyNetworkDelay(spec: NetworkDelaySpec): Promise<void> {
    const manifest = {
      apiVersion: "chaos-mesh.org/v1alpha1",
      kind: "NetworkChaos",
      metadata: {
        name: spec.name,
        namespace: spec.namespace,
        labels: {
          "app.kubernetes.io/managed-by": "autonomous-chaos-verifier",
        },
      },
      spec: {
        action: "delay",
        mode: "all",
        selector: {
          namespaces: [spec.targetNamespace],
          labelSelectors: {
            "app.kubernetes.io/name": spec.targetAppLabel,
          },
        },
        delay: {
          latency: spec.latency,
          jitter: spec.jitter,
          correlation: "50",
        },
        direction: "to",
        duration: `${spec.durationSec}s`,
      },
    };

    const path = `/apis/chaos-mesh.org/v1alpha1/namespaces/${spec.namespace}/networkchaos`;
    await this.request("POST", path, manifest);
  }

  async deleteNetworkDelay(namespace: string, name: string): Promise<void> {
    const path = `/apis/chaos-mesh.org/v1alpha1/namespaces/${namespace}/networkchaos/${name}`;
    await this.request("DELETE", path);
  }

  private async request(method: string, path: string, body?: unknown): Promise<void> {
    const url = new URL(path, this.apiServer);
    const payload = body ? JSON.stringify(body) : undefined;

    await new Promise<void>((resolve, reject) => {
      const req = https.request(
        url,
        {
          method,
          ca: this.ca,
          headers: {
            authorization: `Bearer ${this.token}`,
            accept: "application/json",
            ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () => {
            const code = res.statusCode ?? 500;
            // Ignore 404 on DELETE cleanup so aborts are idempotent
            if (code >= 200 && code < 300 || (method === "DELETE" && code === 404)) {
              resolve();
              return;
            }
            reject(
              new Error(`K8s API ${method} ${path} failed (${code}): ${Buffer.concat(chunks).toString("utf-8")}`),
            );
          });
        },
      );
      req.on("error", reject);
      if (payload) {
        req.write(payload);
      }
      req.end();
    });
  }
}

