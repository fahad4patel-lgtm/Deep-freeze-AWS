"""AWS Lambda entrypoint wrapping the DEEPFREEZE FastAPI application."""

from __future__ import annotations

from typing import Any

from deepfreeze.api import app

try:
    from mangum import Mangum

    _mangum_handler = Mangum(app, lifespan="off")
except ImportError:  # pragma: no cover - local dev fallback without mangum installed
    _mangum_handler = None


def _local_apigw_v2_dispatch(event: dict[str, Any]) -> dict[str, Any]:
    """Minimal API Gateway HTTP API v2 dispatcher using Starlette TestClient."""
    from fastapi.testclient import TestClient

    http_ctx = event.get("requestContext", {}).get("http", {})
    method = http_ctx.get("method", event.get("httpMethod", "GET"))
    path = event.get("rawPath", event.get("path", "/health"))
    query = event.get("rawQueryString", "")
    url = f"{path}?{query}" if query else path
    headers = event.get("headers") or {}
    body = event.get("body")

    with TestClient(app) as client:
        resp = client.request(method=method, url=url, headers=headers, content=body)
        return {
            "statusCode": resp.status_code,
            "headers": dict(resp.headers),
            "body": resp.text,
            "isBase64Encoded": False,
        }


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    """AWS Lambda handler invoked by Amazon API Gateway."""
    if _mangum_handler is not None:
        return _mangum_handler(event, context)
    return _local_apigw_v2_dispatch(event)
