"""Local MCP server (stdio & shared tool handlers) for Claude Code, Codex CLI, Cursor, and Antigravity.

Supply ATELIER_MCP_TOKEN in the client environment (stdio) or via Bearer header on POST /mcp (Streamable HTTP).
"""
from __future__ import annotations

import hashlib
import json
import os
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path

from mcp.server.fastmcp import FastMCP
from knowledge import lesson_material, search
from uploads import fs_is_file, win_long_path

server = FastMCP("Ateliê")
DATA = Path(os.environ.get("ATELIER_DATA", Path(__file__).parent / "dados"))
TEXT_EXTENSIONS = {
    ".txt", ".md", ".markdown", ".csv", ".srt", ".vtt", ".json", ".excalidraw",
    ".py", ".ts", ".tsx", ".js", ".jsx", ".sql", ".html", ".css",
    ".yaml", ".yml", ".toml", ".xml", ".sh", ".ps1",
}


def resolve_connection(db: sqlite3.Connection, token: str):
    """Validate an MCP bearer/env token and touch its last_used timestamp."""
    clean = (token or "").strip()
    if not clean:
        raise ValueError("Token MCP ausente.")
    connection = db.execute(
        """SELECT c.*, u.role FROM connections c JOIN users u ON u.id=c.user
           WHERE c.digest=? AND c.revoked=0 AND u.active=1""",
        (hashlib.sha256(clean.encode()).hexdigest(),),
    ).fetchone()
    if not connection:
        raise ValueError("Conexão MCP inexistente ou revogada.")
    db.execute("UPDATE connections SET last_used=CURRENT_TIMESTAMP WHERE id=?", (connection["id"],))
    return connection


@contextmanager
def access():
    token = os.environ.get("ATELIER_MCP_TOKEN", "")
    with closing(sqlite3.connect((DATA / "biblioteca.sqlite").resolve().as_uri() + "?mode=rw", uri=True)) as db:
        db.row_factory = sqlite3.Row
        try:
            connection = resolve_connection(db, token)
            yield db, connection
        finally:
            db.commit()


def course_ids(db: sqlite3.Connection, connection) -> set[int]:
    """Return authorized course IDs for an MCP connection (dynamic all_courses or scoped connection_courses)."""
    uid = connection["user"]
    role = connection["role"]
    all_courses = bool(connection["all_courses"]) if "all_courses" in connection.keys() else False
    access_filter = """f.archived=0 AND (
               ?='root'
               OR EXISTS(SELECT 1 FROM enrollments e WHERE e.course=c.id AND e.user=?)
               OR EXISTS(SELECT 1 FROM formation_enrollments fe WHERE fe.formation=f.id AND fe.user=?)
               OR EXISTS(SELECT 1 FROM category_enrollments ce WHERE ce.category=f.category AND ce.user=?)
               OR EXISTS(
                   SELECT 1 FROM formation_trails ft JOIN formations ff ON ff.id=ft.formation_id
                   WHERE ft.trail_id=t.id AND ff.archived=0 AND (
                       EXISTS(SELECT 1 FROM formation_enrollments fe2 WHERE fe2.formation=ff.id AND fe2.user=?)
                       OR EXISTS(SELECT 1 FROM category_enrollments ce2 WHERE ce2.category=ff.category AND ce2.user=?)
                   )
               )
           )"""
    if all_courses:
        sql = f"""SELECT c.id FROM courses c
                  JOIN trails t ON t.id=c.trail_id
                  JOIN formations f ON f.id=t.formation
                  WHERE {access_filter}"""
        params = (role, uid, uid, uid, uid, uid)
    else:
        sql = f"""SELECT cc.course FROM connection_courses cc
                  JOIN courses c ON c.id=cc.course
                  JOIN trails t ON t.id=c.trail_id
                  JOIN formations f ON f.id=t.formation
                  WHERE cc.connection=? AND {access_filter}"""
        params = (connection["id"], role, uid, uid, uid, uid, uid)
    return {row[0] for row in db.execute(sql, params)}


def ordered_lessons(db: sqlite3.Connection, course: int):
    return db.execute(
        """SELECT l.*, m.title AS module_title, m.copilot AS module_copilot
           FROM lessons l JOIN modules m ON m.id=l.module_id
           WHERE l.course=? ORDER BY m.position, m.id, l.position, l.id""",
        (course,),
    ).fetchall()


def record(db: sqlite3.Connection, connection, lesson: int) -> None:
    db.execute(
        "INSERT OR IGNORE INTO connection_reads VALUES(?, ?, date('now', 'localtime'))",
        (connection["id"], lesson),
    )


def _lesson_prompts(row) -> list[dict]:
    raw_json = row["prompts_json"] if "prompts_json" in row.keys() else "[]"
    try:
        parsed = json.loads(raw_json or "[]")
        if isinstance(parsed, list) and parsed:
            return [
                {"title": str(p.get("title") or "Prompt"), "content": str(p.get("content") or "")}
                for p in parsed
                if isinstance(p, dict) and str(p.get("content") or "").strip()
            ]
    except (TypeError, ValueError):
        pass
    if (row["prompt"] or "").strip():
        return [{"title": "Prompt da aula", "content": row["prompt"]}]
    return []


def _tool_listar_cursos(db: sqlite3.Connection, connection, pagina: int = 1) -> list[dict]:
    ids = course_ids(db, connection)
    rows = db.execute(
        """SELECT c.id, c.title, c.description, t.title AS trail, f.title AS formation,
                  COUNT(DISTINCT m.id) AS modulos, COUNT(l.id) AS aulas
           FROM courses c
           JOIN trails t ON t.id=c.trail_id
           JOIN formations f ON f.id=t.formation
           LEFT JOIN modules m ON m.course=c.id
           LEFT JOIN lessons l ON l.course=c.id
           GROUP BY c.id
           ORDER BY f.id, t.position, c.position, c.id"""
    )
    start = max(0, int(pagina) - 1) * 30
    return [dict(row) for row in rows if row["id"] in ids][start : start + 30]


def _tool_listar_aulas(db: sqlite3.Connection, connection, curso: int, pagina: int = 1) -> list[dict]:
    if int(curso) not in course_ids(db, connection):
        raise ValueError("Curso indisponível.")
    start = max(0, int(pagina) - 1) * 50
    lessons = ordered_lessons(db, int(curso))[start : start + 50]
    res_counts = {
        r[0]: r[1]
        for r in db.execute("SELECT lesson, COUNT(*) FROM resources GROUP BY lesson").fetchall()
    }
    return [
        {
            "id": row["id"],
            "titulo": row["title"],
            "descricao": row["description"] or "",
            "modulo": row["module_title"],
            "modulo_id": row["module_id"],
            "duracao_segundos": row["duration"],
            "tem_transcricao": bool((row["transcript"] or "").strip()),
            "prompts_count": len(_lesson_prompts(row)),
            "recursos_count": res_counts.get(row["id"], 0),
            "tem_copiloto_modulo": bool((row["module_copilot"] or "").strip()),
        }
        for row in lessons
    ]


def _tool_buscar_conteudo(
    db: sqlite3.Connection,
    connection,
    pergunta: str,
    curso: int | None = None,
    port: int | None = None,
) -> list[dict]:
    ids = course_ids(db, connection)
    if curso is not None and int(curso) not in ids:
        raise ValueError("Curso indisponível.")
    target_course = int(curso) if curso is not None else None
    rows = [
        row
        for row in db.execute("SELECT * FROM lessons")
        if row["course"] in ids and (target_course is None or row["course"] == target_course)
    ]
    prev_port = os.environ.get("ATELIER_PORT")
    if port is not None:
        os.environ["ATELIER_PORT"] = str(port)
    try:
        matches = search(db, rows, str(pergunta or "")[:2000])
    finally:
        if port is not None:
            if prev_port is None:
                os.environ.pop("ATELIER_PORT", None)
            else:
                os.environ["ATELIER_PORT"] = prev_port
    for match in matches:
        record(db, connection, match["lesson"])
    return matches


def _tool_ler_aula(db: sqlite3.Connection, connection, aula: int, pagina: int = 1) -> dict:
    aula_id = int(aula)
    row = db.execute(
        """SELECT l.*, m.title AS module_title, m.copilot AS module_copilot,
                  c.title AS course_title, c.copilot AS course_copilot
           FROM lessons l
           JOIN modules m ON m.id=l.module_id
           JOIN courses c ON c.id=l.course
           WHERE l.id=?""",
        (aula_id,),
    ).fetchone()
    if not row or row["course"] not in course_ids(db, connection):
        raise ValueError("Aula indisponível.")
    record(db, connection, aula_id)
    start = max(0, int(pagina) - 1) * 12000
    transcript = row["transcript"] or ""
    try:
        links = json.loads(row["resource_links"] or "[]")
    except (TypeError, ValueError):
        links = []
    return {
        "id": aula_id,
        "curso": row["course_title"],
        "modulo": row["module_title"],
        "titulo": row["title"],
        "descricao": row["description"] or "",
        "transcricao": transcript[start : start + 12000],
        "transcricao_total_chars": len(transcript),
        "pagina": int(pagina),
        "prompts": _lesson_prompts(row),
        "prompt": row["prompt"],
        "tarefas": [t for t in (row["tasks"] or "").splitlines() if t.strip()],
        "ocr": row["visual_text"],
        "links": links,
        "copiloto": row["module_copilot"] or row["course_copilot"] or "",
        "modulo_id": row["module_id"],
        "curso_id": row["course"],
        "recursos": lesson_material(db, row),
    }


def _tool_ler_recurso(db: sqlite3.Connection, connection, recurso_id: int) -> dict:
    rid = int(recurso_id)
    res = db.execute(
        "SELECT r.*, l.course, l.title AS lesson_title FROM resources r JOIN lessons l ON l.id=r.lesson WHERE r.id=?",
        (rid,),
    ).fetchone()
    if not res or res["course"] not in course_ids(db, connection):
        raise ValueError("Recurso indisponível.")
    path = Path(res["path"])
    suffix = Path(res["title"]).suffix.lower() or path.suffix.lower()
    content = ""
    readable = suffix in TEXT_EXTENSIONS
    if readable and fs_is_file(res["path"]):
        try:
            with open(win_long_path(res["path"]), "r", encoding="utf-8-sig", errors="replace") as fh:
                content = fh.read(50000)
        except OSError:
            content = ""
    return {
        "id": res["id"],
        "aula": res["lesson"],
        "aula_titulo": res["lesson_title"],
        "nome": res["title"],
        "extensao": suffix,
        "legivel_como_texto": readable,
        "conteudo": content,
        "nota": "" if readable else "Arquivo binário; abra ou baixe diretamente pela plataforma Ateliê.",
    }


def _tool_obter_copiloto(
    db: sqlite3.Connection, connection, curso: int, modulo: int | None = None
) -> dict:
    cid = int(curso)
    if cid not in course_ids(db, connection):
        raise ValueError("Curso indisponível.")
    course_row = db.execute(
        "SELECT id, title, copilot, copilot_subtitle FROM courses WHERE id=?",
        (cid,),
    ).fetchone()
    if not course_row:
        raise ValueError("Curso não encontrado.")
    if modulo is not None:
        mod_row = db.execute(
            "SELECT id, title, description, copilot, copilot_subtitle FROM modules WHERE id=? AND course=?",
            (int(modulo), cid),
        ).fetchone()
    else:
        mod_row = db.execute(
            "SELECT id, title, description, copilot, copilot_subtitle FROM modules WHERE course=? AND copilot<>'' ORDER BY position, id LIMIT 1",
            (cid,),
        ).fetchone()
    lessons = ordered_lessons(db, cid)
    if mod_row:
        lessons = [l for l in lessons if l["module_id"] == mod_row["id"]]
    prompt = ((mod_row["copilot"] if mod_row else "") or course_row["copilot"] or "").strip()
    subtitle = ((mod_row["copilot_subtitle"] if mod_row else "") or course_row["copilot_subtitle"] or "").strip()
    return {
        "curso_id": course_row["id"],
        "curso": course_row["title"],
        "modulo_id": mod_row["id"] if mod_row else None,
        "modulo": mod_row["title"] if mod_row else None,
        "subtitulo": subtitle,
        "copiloto": prompt,
        "aulas": [
            {
                "id": l["id"],
                "titulo": l["title"],
                "secao_interna": l["topic"] if "topic" in l.keys() else "",
                "prompts_count": len(_lesson_prompts(l)),
            }
            for l in lessons
        ],
    }


def _tool_preparar_projeto(
    db: sqlite3.Connection,
    connection,
    curso: int,
    objetivo: str,
    modulo: int | None = None,
    port: int | None = None,
) -> dict:
    cid = int(curso)
    matches = _tool_buscar_conteudo(db, connection, objetivo, cid, port=port)
    row = db.execute("SELECT title, copilot, copilot_subtitle FROM courses WHERE id=?", (cid,)).fetchone()
    if modulo is not None:
        modules = db.execute(
            "SELECT id, title, copilot, copilot_subtitle FROM modules WHERE course=? AND id=?",
            (cid, int(modulo)),
        ).fetchall()
    else:
        modules = db.execute(
            "SELECT id, title, copilot, copilot_subtitle FROM modules WHERE course=? AND copilot<>'' ORDER BY position, id",
            (cid,),
        ).fetchall()
    return {
        "curso": row["title"],
        "objetivo": str(objetivo or "")[:2000],
        "instrucoes": row["copilot"],
        "subtitulo": row["copilot_subtitle"],
        "instrucoes_por_modulo": [dict(m) for m in modules],
        "referencias": matches,
    }


MCP_TOOL_SPECS = [
    {
        "name": "listar_cursos",
        "description": "Liste formações, trilhas, cursos e módulos autorizados (30 por página).",
        "inputSchema": {
            "type": "object",
            "properties": {"pagina": {"type": "integer", "default": 1}},
        },
    },
    {
        "name": "listar_aulas",
        "description": "Liste módulos e aulas ordenadas do curso, indicando transcrição, prompts e recursos.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "curso": {"type": "integer"},
                "pagina": {"type": "integer", "default": 1},
            },
            "required": ["curso"],
        },
    },
    {
        "name": "buscar_conteudo",
        "description": "Busque trechos em transcrições, prompts, tarefas e arquivos de texto das aulas.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "pergunta": {"type": "string"},
                "curso": {"type": ["integer", "null"]},
            },
            "required": ["pergunta"],
        },
    },
    {
        "name": "buscar_trechos",
        "description": "Alias para buscar_conteudo.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "pergunta": {"type": "string"},
                "curso": {"type": ["integer", "null"]},
            },
            "required": ["pergunta"],
        },
    },
    {
        "name": "ler_aula",
        "description": "Leia o conteúdo completo da aula: resumo, transcrição paginada, prompts, tarefas, links, copiloto e recursos.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "aula": {"type": "integer"},
                "pagina": {"type": "integer", "default": 1},
            },
            "required": ["aula"],
        },
    },
    {
        "name": "consultar_aula",
        "description": "Alias para ler_aula.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "aula": {"type": "integer"},
                "pagina": {"type": "integer", "default": 1},
            },
            "required": ["aula"],
        },
    },
    {
        "name": "ler_recurso",
        "description": "Leia o conteúdo textual completo de um arquivo anexo da aula (.md, código, .txt, .json, .sql).",
        "inputSchema": {
            "type": "object",
            "properties": {"recurso_id": {"type": "integer"}},
            "required": ["recurso_id"],
        },
    },
    {
        "name": "obter_copiloto",
        "description": "Leia o prompt completo do Copiloto IA de um módulo (ou curso) junto às aulas e recursos para execução via MCP.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "curso": {"type": "integer"},
                "modulo": {"type": ["integer", "null"]},
            },
            "required": ["curso"],
        },
    },
    {
        "name": "preparar_projeto",
        "description": "Prepare um projeto usando o Copiloto IA do curso/módulo, prompts das aulas e trechos relacionados.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "curso": {"type": "integer"},
                "objetivo": {"type": "string"},
                "modulo": {"type": ["integer", "null"]},
            },
            "required": ["curso", "objetivo"],
        },
    },
]


def dispatch_mcp_tool(
    db: sqlite3.Connection,
    connection,
    name: str,
    arguments: dict | None = None,
    port: int | None = None,
):
    """Execute one MCP tool by name using an already-authenticated DB + connection."""
    args = arguments or {}
    if name == "listar_cursos":
        return _tool_listar_cursos(db, connection, pagina=args.get("pagina", 1))
    if name == "listar_aulas":
        return _tool_listar_aulas(db, connection, curso=args["curso"], pagina=args.get("pagina", 1))
    if name in {"buscar_conteudo", "buscar_trechos"}:
        return _tool_buscar_conteudo(
            db, connection, pergunta=args["pergunta"], curso=args.get("curso"), port=port
        )
    if name in {"ler_aula", "consultar_aula"}:
        return _tool_ler_aula(db, connection, aula=args["aula"], pagina=args.get("pagina", 1))
    if name == "ler_recurso":
        return _tool_ler_recurso(db, connection, recurso_id=args["recurso_id"])
    if name == "obter_copiloto":
        return _tool_obter_copiloto(db, connection, curso=args["curso"], modulo=args.get("modulo"))
    if name == "preparar_projeto":
        return _tool_preparar_projeto(
            db,
            connection,
            curso=args["curso"],
            objetivo=args["objetivo"],
            modulo=args.get("modulo"),
            port=port,
        )
    raise ValueError(f"Ferramenta MCP desconhecida: {name}")


@server.tool()
def listar_cursos(pagina: int = 1) -> list[dict]:
    """Liste formações, trilhas, cursos e módulos autorizados (30 por página)."""
    with access() as (db, connection):
        return _tool_listar_cursos(db, connection, pagina=pagina)


@server.tool()
def listar_aulas(curso: int, pagina: int = 1) -> list[dict]:
    """Liste módulos e aulas ordenadas do curso, indicando transcrição, prompts e recursos."""
    with access() as (db, connection):
        return _tool_listar_aulas(db, connection, curso=curso, pagina=pagina)


@server.tool()
def buscar_conteudo(pergunta: str, curso: int | None = None) -> list[dict]:
    """Busque trechos em transcrições, prompts, tarefas e arquivos de texto das aulas."""
    with access() as (db, connection):
        return _tool_buscar_conteudo(db, connection, pergunta=pergunta, curso=curso)


@server.tool()
def buscar_trechos(pergunta: str, curso: int | None = None) -> list[dict]:
    """Alias para buscar_conteudo."""
    return buscar_conteudo(pergunta=pergunta, curso=curso)


@server.tool()
def ler_aula(aula: int, pagina: int = 1) -> dict:
    """Leia o conteúdo completo da aula: resumo, transcrição paginada, todos os prompts, tarefas, links, copiloto e recursos."""
    with access() as (db, connection):
        return _tool_ler_aula(db, connection, aula=aula, pagina=pagina)


@server.tool()
def consultar_aula(aula: int, pagina: int = 1) -> dict:
    """Alias para ler_aula."""
    return ler_aula(aula=aula, pagina=pagina)


@server.tool()
def ler_recurso(recurso_id: int) -> dict:
    """Leia o conteúdo textual completo de um arquivo anexo da aula (kit, .md, código, .txt, .json, .sql)."""
    with access() as (db, connection):
        return _tool_ler_recurso(db, connection, recurso_id=recurso_id)


@server.tool()
def obter_copiloto(curso: int, modulo: int | None = None) -> dict:
    """Leia o prompt completo do Copiloto IA de um módulo (ou curso) junto às aulas e recursos para execução via MCP."""
    with access() as (db, connection):
        return _tool_obter_copiloto(db, connection, curso=curso, modulo=modulo)


@server.tool()
def preparar_projeto(curso: int, objetivo: str, modulo: int | None = None) -> dict:
    """Prepare um projeto usando o Copiloto IA do curso/módulo, prompts das aulas e trechos relacionados."""
    with access() as (db, connection):
        return _tool_preparar_projeto(db, connection, curso=curso, objetivo=objetivo, modulo=modulo)


if __name__ == "__main__":
    server.run(transport="stdio")
