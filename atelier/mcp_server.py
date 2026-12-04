"""Launch as a local MCP stdio server. Supply ATELIER_MCP_TOKEN in the client environment."""
import hashlib
import os
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path

from mcp.server.fastmcp import FastMCP
from knowledge import lesson_material, search

server = FastMCP("Ateliê")
DATA = Path(os.environ.get("ATELIER_DATA",Path(__file__).parent / "dados"))


@contextmanager
def access():
    token = os.environ.get("ATELIER_MCP_TOKEN", "")
    with closing(sqlite3.connect((DATA / "biblioteca.sqlite").resolve().as_uri() + "?mode=rw",uri=True)) as db:
        db.row_factory = sqlite3.Row
        try:
            connection = db.execute("""SELECT c.*,u.role FROM connections c JOIN users u ON u.id=c.user
                                     WHERE c.digest=? AND c.revoked=0 AND u.active=1""",
                                    (hashlib.sha256(token.encode()).hexdigest(),)).fetchone()
            if not connection:
                raise ValueError("Conexão inexistente ou revogada.")
            db.execute("UPDATE connections SET last_used=CURRENT_TIMESTAMP WHERE id=?", (connection["id"],))
            yield db,connection
        finally:
            db.commit()


def course_ids(db, connection):
    return {row[0] for row in db.execute("""SELECT course FROM connection_courses cc
        WHERE connection=? AND (?='root' OR EXISTS(
            SELECT 1 FROM enrollments e WHERE e.course=cc.course AND e.user=?))""",
        (connection["id"],connection["role"],connection["user"]))}


def ordered_lessons(db, course):
    return db.execute("""SELECT l.*,m.title AS module_title FROM lessons l JOIN modules m ON m.id=l.module_id
                        WHERE l.course=? ORDER BY m.position,m.id,l.position,l.id""",(course,)).fetchall()


def record(db, connection, lesson):
    db.execute("INSERT OR IGNORE INTO connection_reads VALUES(?,?,date('now','localtime'))",
               (connection["id"],lesson))


@server.tool()
def listar_cursos(pagina: int = 1) -> list[dict]:
    """Liste cursos permitidos, 30 por página."""
    with access() as (db, connection):
        ids = course_ids(db,connection)
        rows = db.execute("""SELECT c.id,c.title,c.description,t.title AS trail FROM courses c
                             JOIN trails t ON t.id=c.trail_id ORDER BY c.position,c.id""")
        start = max(0,pagina-1)*30
        return [dict(row) for row in rows if row["id"] in ids][start:start+30]


@server.tool()
def listar_aulas(curso: int, pagina: int = 1) -> list[dict]:
    """Liste a estrutura do curso e a disponibilidade de transcrição."""
    with access() as (db, connection):
        if curso not in course_ids(db,connection):
            raise ValueError("Curso indisponível.")
        start = max(0,pagina-1)*50
        return [{"id": row["id"],"titulo": row["title"],"modulo": row["module_title"],
                 "tem_transcricao": bool(row["transcript"])} for row in ordered_lessons(db,curso)[start:start+50]]


@server.tool()
def buscar_trechos(pergunta: str, curso: int | None = None) -> list[dict]:
    """Busque trechos de materiais, com identificadores de aula e timestamps quando presentes."""
    with access() as (db, connection):
        ids = course_ids(db,connection)
        if curso is not None and curso not in ids:
            raise ValueError("Curso indisponível.")
        rows = [row for row in db.execute("SELECT * FROM lessons")
                if row["course"] in ids and (curso is None or row["course"] == curso)]
        matches = search(db,rows,pergunta[:2000])
        for match in matches:
            record(db,connection,match["lesson"])
        return matches


@server.tool()
def consultar_aula(aula: int, pagina: int = 1) -> dict:
    """Consulte transcrição paginada, prompts, tarefas, OCR e recursos textuais."""
    with access() as (db, connection):
        row = db.execute("SELECT * FROM lessons WHERE id=?",(aula,)).fetchone()
        if not row or row["course"] not in course_ids(db,connection):
            raise ValueError("Aula indisponível.")
        record(db,connection,aula)
        start = max(0,pagina-1)*12000
        return {"id": aula,"titulo": row["title"],"transcricao": row["transcript"][start:start+12000],
                "prompt": row["prompt"],"tarefas": row["tasks"],"ocr": row["visual_text"],
                "recursos": lesson_material(db,row)}


@server.tool()
def preparar_projeto(curso: int, objetivo: str) -> dict:
    """Prepare um projeto usando o copiloto do curso e trechos relacionados."""
    matches = buscar_trechos(objetivo,curso)
    with access() as (db, connection):
        if curso not in course_ids(db,connection):
            raise ValueError("Curso indisponível.")
        row = db.execute("SELECT title,copilot FROM courses WHERE id=?",(curso,)).fetchone()
        modules = db.execute("SELECT title,copilot FROM modules WHERE course=? AND copilot<>'' ORDER BY position,id",(curso,))
        return {"curso": row["title"],"objetivo": objetivo[:2000],"instrucoes": row["copilot"],
                "instrucoes_por_modulo":[dict(module) for module in modules],
                "referencias": matches}


if __name__ == "__main__":
    server.run(transport="stdio")
