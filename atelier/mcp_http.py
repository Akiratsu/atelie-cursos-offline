"""Streamable HTTP MCP endpoint (/mcp) compatible with Claude Code, Cursor, Codex, and Antigravity."""
from __future__ import annotations

import html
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


def _render_mcp_browser_page(mcp_url: str, profile_url: str) -> str:
    safe_url = html.escape(mcp_url, quote=True)
    safe_profile = html.escape(profile_url, quote=True)
    return f"""<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Conector do Ateliê | MCP Local</title>
  <style>
    :root {{
      color-scheme: light dark;
      --borda: #8884;
      --fundo: #8881;
      --acento: #4c6ef5;
    }}
    body {{
      font-family: system-ui, -apple-system, sans-serif;
      max-width: 40rem;
      margin: 3rem auto;
      padding: 0 1rem;
      line-height: 1.5;
    }}
    h1 {{ font-size: 1.5rem; margin-bottom: .25rem; }}
    h2 {{ font-size: 1rem; margin: 1.5rem 0 .25rem; }}
    .end {{
      display: flex;
      gap: .5rem;
      align-items: center;
      background: var(--fundo);
      border: 1px solid var(--borda);
      border-radius: .5rem;
      padding: .5rem .75rem;
      margin: 1rem 0;
    }}
    .end code {{ flex: 1; overflow-x: auto; font-size: .875rem; }}
    button {{
      background: var(--acento);
      color: #fff;
      border: 0;
      border-radius: .375rem;
      padding: .45rem .85rem;
      font-weight: 600;
      cursor: pointer;
    }}
    pre {{
      background: var(--fundo);
      border: 1px solid var(--borda);
      border-radius: .5rem;
      padding: .75rem 1rem;
      overflow-x: auto;
      font-size: .82rem;
    }}
    a {{ color: var(--acento); }}
  </style>
</head>
<body>
  <h1>Conector do Ateliê (MCP Local)</h1>
  <p>Este endereço não abre como painel no navegador. Ele serve para colar no seu assistente de IA, que passa a consultar o conteúdo dos seus cursos offline.</p>

  <div class="end">
    <code id="mcp-url">{safe_url}</code>
    <button type="button" id="copiar">Copiar</button>
  </div>

  <h2>Claude Code</h2>
  <pre>claude mcp add --transport http atelie {safe_url} --header "Authorization: Bearer &lt;SEU_TOKEN_MCP&gt;"</pre>

  <h2>Cursor, Antigravity e outros editores</h2>
  <p>Adicione ao <code>mcp.json</code> do seu editor (ou use o modo <strong>Stdio Local</strong>):</p>
  <pre>{{
  "mcpServers": {{
    "atelie": {{
      "url": "{safe_url}",
      "headers": {{
        "Authorization": "Bearer &lt;SEU_TOKEN_MCP&gt;"
      }}
    }}
  }}
}}</pre>

  <h2>Claude Desktop / Codex CLI</h2>
  <p>Para clientes locais offline, você também pode copiar o comando <code>config.toml</code> (Codex) ou o JSON <code>stdio</code> diretamente na página de conexões.</p>

  <p style="margin-top: 2rem;">Na hora de conectar, gere sua chave de acesso na plataforma: suas conexões ficam no perfil em <a href="{safe_profile}">Conexões de IA</a>.</p>

  <script>
    document.getElementById('copiar').addEventListener('click', async function () {{
      const btn = this;
      const url = document.getElementById('mcp-url').textContent || '';
      await navigator.clipboard.writeText(url);
      btn.textContent = 'Copiado!';
      setTimeout(() => {{ btn.textContent = 'Copiar'; }}, 1500);
    }});
  </script>
</body>
</html>"""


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
        if "text/html" in accept:
            base = request.host_url.rstrip("/")
            return Response(
                _render_mcp_browser_page(f"{base}/mcp", f"{base}/perfil"),
                status=200,
                mimetype="text/html",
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
