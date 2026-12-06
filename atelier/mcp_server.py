"""Local MCP stdio server for Codex, Claude Code, Cursor, and Antigravity.

Supply ATELIER_MCP_TOKEN in the client environment.
"""
import hashlib
import json
import os
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path

from mcp.server.fastmcp import FastMCP
from knowledge import lesson_material, search

server = FastMCP("Ateliê")
DATA = Path(os.environ.get("ATELIER_DATA", Path(__file__).parent / "dados"))
TEXT_EXTENSIONS = {
    ".txt", ".md", ".markdown", ".csv", ".srt", ".vtt", ".json", ".excalidraw",
    ".py", ".ts", ".tsx", ".js", ".jsx", ".sql", ".html", ".css",
    ".yaml", ".yml", ".toml", ".xml", ".sh", ".ps1",
}


@contextmanager
def access():
    token = os.environ.get("ATELIER_MCP_TOKEN", "")
    with closing(sqlite3.connect((DATA / "biblioteca.sqlite").resolve().as_uri() + "?mode=rw", uri=True)) as db:
        db.row_factory = sqlite3.Row
        try:
            connection = db.execute(
                """SELECT c.*, u.role FROM connections c JOIN users u ON u.id=c.user
                   WHERE c.digest=? AND c.revoked=0 AND u.active=1""",
                (hashlib.sha256(token.encode()).hexdigest(),),
            ).fetchone()
            if not connection:
                raise ValueError("Conexão MCP inexistente ou revogada.")
            db.execute("UPDATE connections SET last_used=CURRENT_TIMESTAMP WHERE id=?", (connection["id"],))
            yield db, connection
        finally:
            db.commit()


def course_ids(db, connection):
    return {
        row[0]
        for row in db.execute(
            """SELECT cc.course FROM connection_courses cc
               JOIN courses c ON c.id=cc.course JOIN trails t ON t.id=c.trail_id JOIN formations f ON f.id=t.formation
               WHERE connection=? AND f.archived=0 AND (?='root' OR EXISTS(
                   SELECT 1 FROM enrollments e WHERE e.course=cc.course AND e.user=?))""",
            (connection["id"], connection["role"], connection["user"]),
        )
    }


def ordered_lessons(db, course):
    return db.execute(
        """SELECT l.*, m.title AS module_title, m.copilot AS module_copilot
           FROM lessons l JOIN modules m ON m.id=l.module_id
           WHERE l.course=? ORDER BY m.position, m.id, l.position, l.id""",
        (course,),
    ).fetchall()


def record(db, connection, lesson):
    db.execute(
        "INSERT OR IGNORE INTO connection_reads VALUES(?, ?, date('now', 'localtime'))",
        (connection["id"], lesson),
    )


def _lesson_prompts(row):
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


@server.tool()
def listar_cursos(pagina: int = 1) -> list[dict]:
    """Liste formações, trilhas, cursos e módulos autorizados (30 por página)."""
    with access() as (db, connection):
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
        start = max(0, pagina - 1) * 30
        return [dict(row) for row in rows if row["id"] in ids][start : start + 30]


@server.tool()
def listar_aulas(curso: int, pagina: int = 1) -> list[dict]:
    """Liste módulos e aulas ordenadas do curso, indicando transcrição, prompts e recursos."""
    with access() as (db, connection):
        if curso not in course_ids(db, connection):
            raise ValueError("Curso indisponível.")
        start = max(0, pagina - 1) * 50
        lessons = ordered_lessons(db, curso)[start : start + 50]
        res_counts = {
            r[0]: r[1]
            for r in db.execute(
                "SELECT lesson, COUNT(*) FROM resources GROUP BY lesson"
            ).fetchall()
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


@server.tool()
def buscar_conteudo(pergunta: str, curso: int | None = None) -> list[dict]:
    """Busque trechos em transcrições, prompts, tarefas e arquivos de texto das aulas."""
    with access() as (db, connection):
        ids = course_ids(db, connection)
        if curso is not None and curso not in ids:
            raise ValueError("Curso indisponível.")
        rows = [
            row
            for row in db.execute("SELECT * FROM lessons")
            if row["course"] in ids and (curso is None or row["course"] == curso)
        ]
        matches = search(db, rows, pergunta[:2000])
        for match in matches:
            record(db, connection, match["lesson"])
        return matches


@server.tool()
def buscar_trechos(pergunta: str, curso: int | None = None) -> list[dict]:
    """Alias para buscar_conteudo."""
    return buscar_conteudo(pergunta=pergunta, curso=curso)


@server.tool()
def ler_aula(aula: int, pagina: int = 1) -> dict:
    """Leia o conteúdo completo da aula: resumo, transcrição paginada, todos os prompts, tarefas, links, copiloto e recursos."""
    with access() as (db, connection):
        row = db.execute(
            """SELECT l.*, m.title AS module_title, m.copilot AS module_copilot,
                      c.title AS course_title, c.copilot AS course_copilot
               FROM lessons l
               JOIN modules m ON m.id=l.module_id
               JOIN courses c ON c.id=l.course
               WHERE l.id=?""",
            (aula,),
        ).fetchone()
        if not row or row["course"] not in course_ids(db, connection):
            raise ValueError("Aula indisponível.")
        record(db, connection, aula)
        start = max(0, pagina - 1) * 12000
        transcript = row["transcript"] or ""
        try:
            links = json.loads(row["resource_links"] or "[]")
        except (TypeError, ValueError):
            links = []
        return {
            "id": aula,
            "curso": row["course_title"],
            "modulo": row["module_title"],
            "titulo": row["title"],
            "descricao": row["description"] or "",
            "transcricao": transcript[start : start + 12000],
            "transcricao_total_chars": len(transcript),
            "pagina": pagina,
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


@server.tool()
def consultar_aula(aula: int, pagina: int = 1) -> dict:
    """Alias para ler_aula."""
    return ler_aula(aula=aula, pagina=pagina)


@server.tool()
def ler_recurso(recurso_id: int) -> dict:
    """Leia o conteúdo textual completo de um arquivo anexo da aula (kit, .md, código, .txt, .json, .sql)."""
    with access() as (db, connection):
        res = db.execute(
            "SELECT r.*, l.course, l.title AS lesson_title FROM resources r JOIN lessons l ON l.id=r.lesson WHERE r.id=?",
            (recurso_id,),
        ).fetchone()
        if not res or res["course"] not in course_ids(db, connection):
            raise ValueError("Recurso indisponível.")
        path = Path(res["path"])
        suffix = Path(res["title"]).suffix.lower() or path.suffix.lower()
        content = ""
        readable = suffix in TEXT_EXTENSIONS
        if readable and path.is_file():
            try:
                content = path.read_text(encoding="utf-8-sig", errors="replace")[:50000]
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


@server.tool()
def obter_copiloto(curso: int, modulo: int | None = None) -> dict:
    """Leia o prompt completo do Copiloto IA de um módulo (ou curso) junto às aulas e recursos para execução via MCP."""
    with access() as (db, connection):
        if curso not in course_ids(db, connection):
            raise ValueError("Curso indisponível.")
        course_row = db.execute(
            "SELECT id, title, copilot, copilot_subtitle FROM courses WHERE id=?",
            (curso,),
        ).fetchone()
        if not course_row:
            raise ValueError("Curso não encontrado.")
        mod_row = None
        if modulo is not None:
            mod_row = db.execute(
                "SELECT id, title, description, copilot, copilot_subtitle FROM modules WHERE id=? AND course=?",
                (modulo, curso),
            ).fetchone()
        else:
            mod_row = db.execute(
                "SELECT id, title, description, copilot, copilot_subtitle FROM modules WHERE course=? AND copilot<>'' ORDER BY position, id LIMIT 1",
                (curso,),
            ).fetchone()
        lessons = ordered_lessons(db, curso)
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


@server.tool()
def preparar_projeto(curso: int, objetivo: str, modulo: int | None = None) -> dict:
    """Prepare um projeto usando o Copiloto IA do curso/módulo, prompts das aulas e trechos relacionados."""
    matches = buscar_conteudo(objetivo, curso)
    with access() as (db, connection):
        if curso not in course_ids(db, connection):
            raise ValueError("Curso indisponível.")
        row = db.execute("SELECT title, copilot, copilot_subtitle FROM courses WHERE id=?", (curso,)).fetchone()
        if modulo is not None:
            modules = db.execute(
                "SELECT id, title, copilot, copilot_subtitle FROM modules WHERE course=? AND id=?",
                (curso, modulo),
            ).fetchall()
        else:
            modules = db.execute(
                "SELECT id, title, copilot, copilot_subtitle FROM modules WHERE course=? AND copilot<>'' ORDER BY position, id",
                (curso,),
            ).fetchall()
        return {
            "curso": row["title"],
            "objetivo": objetivo[:2000],
            "instrucoes": row["copilot"],
            "subtitulo": row["copilot_subtitle"],
            "instrucoes_por_modulo": [dict(m) for m in modules],
            "referencias": matches,
        }


if __name__ == "__main__":
    server.run(transport="stdio")
