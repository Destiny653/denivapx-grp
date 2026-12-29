from collections.abc import Sequence

from denivapx.http.transport import Transport
from denivapx.types.images import EdgeTelemetryEvent, EdgeTelemetryResult


class TelemetryResource:
    def __init__(self, transport: Transport):
        self.transport = transport

    def report_edge_events(
        self,
        events: Sequence[EdgeTelemetryEvent],
        *,
        edge_secret: str | None = None,
    ) -> EdgeTelemetryResult:
        if not events:
            raise ValueError("report_edge_events requires at least one event")
        headers = {"X-DVX-Edge-Secret": edge_secret} if edge_secret else None
        payload = self.transport.request(
            "POST",
            "/v1/telemetry/edge",
            json={
                "events": [
                    {
                        **({"organization_id": ev.organization_id} if ev.organization_id else {}),
                        **({"object_key": ev.object_key} if ev.object_key else {}),
                        "cache_status": ev.cache_status,
                        "count": ev.count,
                        "bytes": ev.bytes,
                    }
                    for ev in events
                ]
            },
            headers=headers,
        ).json()
        return EdgeTelemetryResult(
            accepted=int(payload["accepted"]),
            cache_hits=int(payload["cache_hits"]),
            origin_reads=int(payload["origin_reads"]),
            egress_bytes_unmetered=int(payload["egress_bytes_unmetered"]),
        )
