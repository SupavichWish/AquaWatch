"""
Small Supabase REST helper for the mock data service: settings from ../website/.env, plus
select / insert / delete on the readings table. Writes use SUPABASE_SERVICE_ROLE_KEY when it is
set (keep that key on this computer only), otherwise the publishable key, which can only write
while Row Level Security is off for the table.
"""
from __future__ import annotations

import json
import os
import urllib.error
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ENV_FILES = [os.path.join(HERE, "..", "website", ".env"), os.path.join(HERE, "..", "website", ".env.local"),
             os.path.join(HERE, ".env")]
PAGE = 1000


def load_env() -> dict:
    env = {}
    for p in ENV_FILES:
        if os.path.exists(p):
            with open(p, encoding="utf8") as f:
                for line in f:
                    line = line.strip()
                    if line and not line.startswith("#") and "=" in line:
                        k, v = line.split("=", 1)
                        env.setdefault(k.strip(), v.strip().strip("'\""))
    env.update({k: v for k, v in os.environ.items() if k.startswith(("SUPABASE", "NEXT_PUBLIC_SUPABASE", "MOCK_"))})
    return env


class Table:
    def __init__(self, env: dict, table: str | None = None):
        self.url = (env.get("SUPABASE_URL") or env.get("NEXT_PUBLIC_SUPABASE_URL") or "").rstrip("/")
        self.key = (env.get("SUPABASE_SERVICE_ROLE_KEY") or env.get("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")
                    or env.get("NEXT_PUBLIC_SUPABASE_ANON_KEY") or env.get("SUPABASE_KEY"))
        self.name = table or env.get("MOCK_TABLE") or env.get("SUPABASE_TABLE") or "water_usage"
        if not self.url or not self.key:
            raise SystemExit("Supabase URL or key missing from website/.env")

    def _req(self, query: str, method="GET", body=None, prefer: str | None = None):
        headers = {"apikey": self.key, "Authorization": f"Bearer {self.key}", "Content-Type": "application/json"}
        if prefer:
            headers["Prefer"] = prefer
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(f"{self.url}/rest/v1/{urllib.parse.quote(self.name)}?{query}",
                                     data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                text = r.read().decode()
                return json.loads(text) if text else None
        except urllib.error.HTTPError as e:
            raise RuntimeError(f"Supabase {method} {self.name} failed ({e.code}): {e.read().decode(errors='replace')[:300]}") from None

    def latest_time(self) -> str | None:
        rows = self._req("select=time_stamp&order=time_stamp.desc&limit=1")
        return rows[0]["time_stamp"] if rows else None

    def times_between(self, start_iso: str, end_iso: str) -> set[str]:
        """Timestamps already in the table in [start, end], as returned by Supabase."""
        out, offset = set(), 0
        q = urllib.parse.urlencode([("select", "time_stamp"), ("time_stamp", f"gte.{start_iso}"),
                                    ("time_stamp", f"lte.{end_iso}"), ("order", "time_stamp.asc")])
        while True:
            rows = self._req(f"{q}&limit={PAGE}&offset={offset}")
            out.update(r["time_stamp"] for r in rows)
            if len(rows) < PAGE:
                return out
            offset += PAGE

    def all_rows(self) -> list[dict]:
        out, offset = [], 0
        while True:
            rows = self._req(f"select=*&order=time_stamp.asc&limit={PAGE}&offset={offset}")
            out += rows
            if len(rows) < PAGE:
                return out
            offset += PAGE

    def insert(self, rows: list[dict]) -> None:
        for i in range(0, len(rows), PAGE):
            self._req("", method="POST", body=rows[i:i + PAGE], prefer="return=minimal")

    def delete_between(self, start_iso: str, end_iso: str) -> None:
        q = urllib.parse.urlencode([("time_stamp", f"gte.{start_iso}"), ("time_stamp", f"lte.{end_iso}")])
        self._req(q, method="DELETE", prefer="return=minimal")


SWITCH_TIME = "1970-01-01T00:00:00+00:00"


def check_alerts(env: dict) -> str | None:
    """Asks the website to check the new readings for alerts (and push notifications for new ones).

    ALERTS_CHECK_URL is the website's /api/alerts/check address; several can be given, separated by
    commas (e.g. the live site and a local dev server). Returns a short summary, or None if unset.
    """
    urls = [u.strip() for u in (env.get("ALERTS_CHECK_URL") or "").split(",") if u.strip()]
    if not urls:
        return None
    headers = {"Content-Type": "application/json"}
    if env.get("ALERTS_CHECK_SECRET"):
        headers["x-check-secret"] = env["ALERTS_CHECK_SECRET"]
    out = []
    for url in urls:
        try:
            req = urllib.request.Request(url, data=b"{}", method="POST", headers=headers)
            with urllib.request.urlopen(req, timeout=60) as r:
                body = json.loads(r.read() or b"{}")
            created = body.get("created", 0)
            out.append(f"{created} new alert{'' if created == 1 else 's'}" + (f", {body['pushed']} pushed" if body.get("pushed") else ""))
        except (OSError, ValueError) as e:
            out.append(f"alert check failed at {url} ({e})")
    return "; ".join(out)


def random_anomalies_on(env: dict) -> bool | None:
    """The demo page's switch for random unusual events: True / False, or None if it can't be read.
    It is one fixed row in water_alerts dated 1970-01-01 (see website/lib/demoSwitch.ts)."""
    try:
        q = urllib.parse.urlencode([("select", "cause"), ("started_at", f"eq.{SWITCH_TIME}")])
        rows = Table(env, env.get("SUPABASE_ALERTS_TABLE") or "water_alerts")._req(q)
    except (OSError, RuntimeError):
        return None
    return not (rows and rows[0].get("cause") == "random-anomalies:off")
