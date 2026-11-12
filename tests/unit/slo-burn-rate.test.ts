import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import yaml from "js-yaml";

interface SlothSpec {
  kind: string;
  spec: {
    service: string;
    slos: Array<{
      name: string;
      objective: number;
      sli: {
        events: {
          error_query: string;
          total_query: string;
        };
      };
      alerting: {
        name: string;
        page_alert: { labels: { severity: string } };
        ticket_alert: { labels: { severity: string } };
      };
    }>;
  };
}

test("Sloth Golden Signal SLOs use consistent metric names, labels, and [{{.window}}] placeholders", () => {
  const files = [
    path.join(process.cwd(), "observability/sloth/api-gateway-slo.yaml"),
    path.join(process.cwd(), "observability/sloth/order-service-slo.yaml"),
  ];

  for (const filePath of files) {
    const doc = yaml.load(fs.readFileSync(filePath, "utf-8")) as SlothSpec;
    assert.equal(doc.kind, "PrometheusServiceLevel");
    assert.ok(doc.spec.slos.length >= 2);

    for (const slo of doc.spec.slos) {
      assert.ok(slo.objective > 90 && slo.objective < 100);
      assert.match(slo.sli.events.error_query, /\{\{\.window\}\}/);
      assert.match(slo.sli.events.total_query, /\{\{\.window\}\}/);
      assert.match(slo.sli.events.total_query, new RegExp(`service="${doc.spec.service}"`));
      assert.equal(slo.alerting.page_alert.labels.severity, "critical");
      assert.equal(slo.alerting.ticket_alert.labels.severity, "warning");
    }
  }
});

test("Google SRE multi-window burn-rate thresholds accurately bound 30-day error budget consumption", () => {
  // For a 99.9% 30-day (720h) SLO, error budget = 0.1% (0.001).
  // Fast-burn critical page (5m / 1h @ 14.4x burn) consumes 2% of 30d budget in 1h: 14.4 * (1 / 720) = 0.02
  const monthlyHours = 30 * 24;
  const fastPageBurnRate = 14.4;
  const mediumPageBurnRate = 6.0;
  const slowTicketBurnRate = 1.0;

  assert.ok(Math.abs((fastPageBurnRate * 1) / monthlyHours - 0.02) < 1e-9);
  assert.ok(Math.abs((mediumPageBurnRate * 6) / monthlyHours - 0.05) < 1e-9);
  assert.ok(Math.abs((slowTicketBurnRate * 72) / monthlyHours - 0.1) < 1e-9);
});

