"""Streamable HTTP MCP endpoint (/mcp) compatible with Claude Code, Cursor, Codex, and Antigravity."""
from __future__ import annotations

import json
import secrets
from flask import Blueprint, Response, request

from app_state import PORT, db
from mcp_server import MCP_TOOL_SPECS, dispatch_mcp_tool, resolve_connection

mcp_bp = Blueprint("mcp_http", __name__)

_CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-MCP-Token, Mcp-Session-Id, MCP-Protocol-Version",
    "Access-Control-Expose-Headers": "Mcp-Session-Id",
}


def _extract_token() -> str:
    auth = (request.headers.get("Authorization") or "").strip()
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    header_tok = (request.headers.get("X-MCP-Token") or "").strip()
    if header_tok:
        return header_tok
    return (request.args.get("token") or "").strip()


def _json_rpc_response(payload, status: int = 200, extra_headers: dict | None = None) -> Response:
    headers = dict(_CORS_HEADERS)
    if extra_headers:
        headers.update(extra_headers)
    return Response(
        json.dumps(payload, ensure_ascii=False),
        status=status,
        mimetype="application/json",
        headers=headers,
    )


def _handle_jsonrpc_message(msg: dict, connection) -> tuple[dict | None, dict]:
    msg_id = msg.get("id")
    method = str(msg.get("method") or "")
    params = msg.get("params") if isinstance(msg.get("params"), dict) else {}
    headers: dict = {}

    if msg_id is None:
        # JSON-RPC notifications (e.g. notifications/initialized) expect no response body
        return None, headers

    if method == "initialize":
        proto = str(params.get("protocolVersion") or "2025-03-26")
        session_id = (request.headers.get("Mcp-Session-Id") or "").strip() or secrets.token_hex(16)
        headers["Mcp-Session-Id"] = session_id
        return (
            {
                "jsonrpc": "2.0",
                "id": msg_id,
                "result": {
                    "protocolVersion": proto,
                    "capabilities": {"tools": {"listChanged": False}},
                    "serverInfo": {"name": "Ateliê", "version": "2.0.0"},
                },
            },
            headers,
        )

    if method == "ping":
        return {"jsonrpc": "2.0", "id": msg_id, "result": {}}, headers

    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": msg_id, "result": {"tools": MCP_TOOL_SPECS}}, headers

    if method == "tools/call":
        tool_name = str(params.get("name") or "")
        arguments = params.get("arguments") if isinstance(params.get("arguments"), dict) else {}
        try:
            with db() as conn:
                result = dispatch_mcp_tool(conn, connection, tool_name, arguments, port=PORT)
            return (
                {
                    "jsonrpc": "2.0",
                    "id": msg_id,
                    "result": {
                        "content": [
                            {
                                "type": "text",
                                "text": json.dumps(result, ensure_ascii=False, indent=2),
                            }
                        ],
                        "isError": False,
                    },
                },
                headers,
            )
        except Exception as exc:
            return (
                {
                    "jsonrpc": "2.0",
                    "id": msg_id,
                    "result": {
                        "content": [{"type": "text", "text": str(exc)}],
                        "isError": True,
                    },
                },
                headers,
            )

    return (
        {
            "jsonrpc": "2.0",
            "id": msg_id,
            "error": {"code": -32601, "message": f"Método MCP não suportado: {method}"},
        },
        headers,
    )


@mcp_bp.route("/mcp", methods=["OPTIONS", "GET", "POST", "DELETE"])
def mcp_http_endpoint():
    if request.method == "OPTIONS":
        return Response("", status=204, headers=_CORS_HEADERS)

    if request.method == "DELETE":
        return _json_rpc_response({"ok": True}, status=200)

    if request.method == "GET":
        accept = (request.headers.get("Accept") or "").lower()
        if "text/event-stream" in accept:
            return Response(
                json.dumps({"error": "Stream GET SSE não utilizado; use POST /mcp."}),
                status=405,
                mimetype="application/json",
                headers=_CORS_HEADERS,
            )
        return _json_rpc_response(
            {
                "name": "Ateliê MCP",
                "transport": "streamable-http",
                "endpoint": "/mcp",
                "auth": "Authorization: Bearer <ATELIER_MCP_TOKEN>",
                "tools": [t["name"] for t in MCP_TOOL_SPECS],
            },
            status=200,
        )

    token = _extract_token()
    try:
        with db() as conn:
            connection = resolve_connection(conn, token)
    except ValueError as exc:
        return _json_rpc_response(
            {
                "jsonrpc": "2.0",
                "id": None,
                "error": {"code": -32001, "message": str(exc)},
            },
            status=401,
            extra_headers={"WWW-Authenticate": 'Bearer realm="atelie-mcp"'},
        )

    raw_body = request.get_json(silent=True)
    if isinstance(raw_body, list):
        replies = []
        extra_headers: dict = {}
        for item in raw_body:
            if not isinstance(item, dict):
                continue
            reply, hdrs = _handle_jsonrpc_message(item, connection)
            extra_headers.update(hdrs)
            if reply is not None:
                replies.append(reply)
        if not replies:
            return Response("", status=202, headers={**_CORS_HEADERS, **extra_headers})
        return _json_rpc_response(replies, status=200, extra_headers=extra_headers)

    if not isinstance(raw_body, dict):
        return _json_rpc_response(
            {
                "jsonrpc": "2.0",
                "id": None,
                "error": {"code": -32700, "message": "JSON-RPC inválido."},
            },
            status=400,
        )

    reply, extra_headers = _handle_jsonrpc_message(raw_body, connection)
    if reply is None:
        return Response("", status=202, headers={**_CORS_HEADERS, **extra_headers})
    return _json_rpc_response(reply, status=200, extra_headers=extra_headers)
