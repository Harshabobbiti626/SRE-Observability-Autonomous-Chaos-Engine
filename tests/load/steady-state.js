import http from "k6/http";
import { check, sleep } from "k6";

export const options = {
  vus: 10,
  duration: "3m",
  thresholds: {
    http_req_duration: ["p(99)<300"],
    "http_req_failed{expected_response:true}": ["rate<0.01"],
  },
};

const BASE_URL = __ENV.GATEWAY_URL || "http://localhost:8080";

export default function () {
  const payload = JSON.stringify({
    amountCents: Math.floor(Math.random() * 10000) + 500,
  });

  const res = http.post(`${BASE_URL}/api/v1/orders`, payload, {
    headers: { "Content-Type": "application/json" },
  });

  check(res, {
    "status is 201 (confirmed) or 202 (circuit fallback)": (r) => r.status === 201 || r.status === 202,
  });

  sleep(0.2);
}

