import asyncio
import html
import io
import json
import os
import re
import sqlite3
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from PIL import Image
import av
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

from backup import backup, restore


class OfflineFlow(unittest.TestCase):
    def test_catalog_and_connector(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            data = root / "data"
            os.environ["ATELIER_DATA"] = str(data)
            from app import app
            app.testing = True
            client = app.test_client()

            def post(path, client=client, **fields):
                with client.session_transaction() as state:
                    fields["csrf"] = state["csrf"]
                return client.post(path,data=fields)

            client.get("/login")
            self.assertEqual(post("/login",name="Root",password="fixture-123").status_code,302)
            self.assertEqual(post("/admin",action="formation",title="Desenho").status_code,302)
            banner = io.BytesIO()
            Image.new("RGB",(320,100),"brown").save(banner,"PNG")
            banner.seek(0)
            self.assertEqual(post("/admin",action="edit_formation",id=2,title="Desenho",
                                  formation_cover=(banner,"banner.png")).status_code,302)
            self.assertIn("Abrir área do aluno",client.get("/admin").get_data(as_text=True))
            trail_cover = root / "capa da trilha.png"
            Image.new("RGB",(320,180),"teal").save(trail_cover)
            self.assertEqual(post("/admin",action="trail",formation=2,title="Fundamentos",
                                  trail_cover_path=f'"{trail_cover}"').status_code,302)
            self.assertIn("/arquivo/trilha/1",client.get("/?formacao=2").get_data(as_text=True))
            with client.get("/arquivo/trilha/1") as response:
                self.assertEqual(Image.open(io.BytesIO(response.data)).size,(1080,607))
            cover = io.BytesIO()
            Image.new("RGB",(64,36),"brown").save(cover,"PNG")
            cover.seek(0)
            self.assertEqual(post("/admin",action="course",title="Perspectiva",trail_id=1,
                                  cover=(cover,"capa.png"),copilot="Desenhe um cubo.").status_code,302)
            self.assertEqual(post("/admin",action="module",course=1,title="Traços").status_code,302)
            self.assertEqual(post("/admin",action="edit_module",id=1,title="Traços básicos",
                                  copilot="Pratique linhas paralelas.").status_code,302)
            frame = Image.new("RGB",(64,36),"white")
            sample = root / "sample.mp4"
            with av.open(str(sample),"w") as output:
                stream = output.add_stream("mpeg4",rate=24)
                stream.width,stream.height,stream.pix_fmt = 64,36,"yuv420p"
                output.mux(stream.encode(av.VideoFrame.from_image(frame)))
                output.mux(stream.encode(None))
            video_bytes = sample.read_bytes()
            handout = root / "Exercício.txt"
            handout.write_text("Exercício de perspectiva.",encoding="utf-8")
            self.assertEqual(post("/admin",action="lesson",course=1,module=1,title="Linha",
                                  video_path=str(sample),assets_path=str(handout),
                                  description="Comece pelo ponto de fuga.",duration="7",
                                  transcript="00:00:02.000 --> 00:00:03.000\nExercício de perspectiva.",
                                  tasks="Praticar").status_code,302)
            invalid = post("/admin",action="edit_lesson",id=1,title="Linha",module=1,
                           video=(io.BytesIO(b"invalido"),"aula.exe"))
            self.assertIn("Formato de arquivo", invalid.get_data(as_text=True))
            catalog = client.get("/?formacao=2").get_data(as_text=True)
            self.assertIn("/arquivo/capa/1",catalog)
            self.assertIn("/arquivo/formacao/2",catalog)
            self.assertIn("formation-switch",catalog)
            self.assertNotIn("formation-banner",catalog)
            self.assertIn("formation-card",client.get("/formacoes").get_data(as_text=True))
            self.assertIn('href="/trilha/1"',catalog)
            self.assertIn('course-strip expanded',client.get("/trilha/1").get_data(as_text=True))
            self.assertIn('value="1" selected',client.get("/admin?trilha=1").get_data(as_text=True))
            for variant, dimensions in (("formacao",(1080,607)),("formacao-mobile",(607,1080))):
                with client.get(f"/arquivo/{variant}/2") as response:
                    self.assertEqual(response.mimetype,"image/webp")
                    self.assertEqual(Image.open(io.BytesIO(response.data)).size,dimensions)
            self.assertIn("Ver todos",catalog)
            self.assertIn("7 min",catalog)
            admin = client.get("/admin").get_data(as_text=True)
            self.assertIn("607 × 1080 px",admin)
            self.assertIn("1080 × 607 px",admin)
            for variant, dimensions in (("capa",(607,1080)),("capa-horizontal",(1080,607))):
                with client.get(f"/arquivo/{variant}/1") as response:
                    self.assertEqual(response.mimetype,"image/webp")
                    self.assertEqual(Image.open(io.BytesIO(response.data)).size,dimensions)
            lesson = client.get("/aula/1").get_data(as_text=True)
            self.assertIn("Comece pelo ponto de fuga.",lesson)
            self.assertIn("1 aula · 7 min",lesson)
            self.assertIn("Traços básicos",lesson)
            self.assertIn("Pratique linhas paralelas.",lesson)
            with client.get("/arquivo/recurso/1") as resource:
                self.assertEqual(resource.data,handout.read_bytes())
            with client.get("/arquivo/video/1",headers={"Range":"bytes=2-4"}) as response:
                self.assertEqual(response.status_code,206)
                self.assertEqual(response.data,video_bytes[2:5])
            folder = root / "origem"
            folder.mkdir()
            (folder / "01.mp4").write_bytes(b"importado")
            self.assertEqual(post("/admin",action="import",title="Acervo",trail_id=1,folder=str(folder)).status_code,302)
            self.assertEqual(post("/admin",action="user",name="Aluno",password="fixture-456").status_code,302)
            student = app.test_client()
            student.get("/login")
            post("/login",student,name="Aluno",password="fixture-456")
            self.assertEqual(student.get("/aula/1").status_code,404)
            self.assertEqual(student.get("/arquivo/formacao/2").status_code,404)
            self.assertEqual(student.get("/").status_code,200)
            post("/admin",action="enroll",user=2,course=1)
            self.assertEqual(student.get("/aula/1").status_code,200)
            self.assertIn("/arquivo/formacao/2",student.get("/").get_data(as_text=True))
            self.assertEqual(student.get("/arquivo/video/2").status_code,404)
            self.assertEqual(post("/aula/1/estudo",student,action="position",position="42").status_code,204)
            self.assertIn('data-position="42.0"',student.get("/aula/1").get_data(as_text=True))
            for _ in range(2):
                post("/aula/1/estudo",student,action="done")
                post("/aula/1/estudo",student,action="tasks",task="0")
            self.assertIn("30 XP",student.get("/aula/1").get_data(as_text=True))
            self.assertIn("+20 XP",student.get("/progresso").get_data(as_text=True))
            post("/aula/1/estudo",student,action="notes",note="Nota exclusiva do aluno")
            self.assertIn("Nota exclusiva do aluno",student.get("/?ver=anotacoes").get_data(as_text=True))
            self.assertNotIn("Nota exclusiva do aluno",client.get("/?ver=anotacoes").get_data(as_text=True))
            self.assertEqual(post("/agenda",student,date="2026-12-04",title="Praticar").status_code,302)
            self.assertEqual(post("/aula/1/estudo",student,action="question",body="Como medir?").status_code,302)
            self.assertIn("Como medir?",student.get("/aula/1").get_data(as_text=True))
            self.assertNotIn("Como medir?",client.get("/aula/1").get_data(as_text=True))

            profile = post("/perfil",student,name="Teste MCP",course="1").get_data(as_text=True)
            config = json.loads(html.unescape(re.search(r'<pre id="mcp-config">(.*?)</pre>',profile,re.S)[1]))
            setup = config["mcpServers"]["atelie"]

            async def verify_connector():
                params = StdioServerParameters(command=sys.executable,args=setup["args"],env=setup["env"])
                async with stdio_client(params) as (reader,writer), ClientSession(reader,writer) as session:
                    await session.initialize()
                    result = await session.call_tool("preparar_projeto",{"curso":1,"objetivo":"perspectiva"})
                    self.assertFalse(result.isError)
                    self.assertIn("cubo",str(result))
                    self.assertIn("linhas paralelas",str(result))
                    denied = await session.call_tool("consultar_aula",{"aula":2})
                    self.assertTrue(denied.isError)
                    post("/perfil",student,action="revoke",id=1)
                    revoked = await session.call_tool("listar_cursos")
                    self.assertTrue(revoked.isError)

            asyncio.run(verify_connector())
            archive = root / "backup.zip"
            backup(data,archive)
            restored = root / "restored"
            restore(archive,restored)
            with closing(sqlite3.connect(restored / "biblioteca.sqlite")) as db:
                restored_video = Path(db.execute("SELECT video FROM lessons WHERE id=1").fetchone()[0])
                self.assertEqual(restored_video.read_bytes(),video_bytes)
                self.assertEqual(db.execute("SELECT COUNT(*) FROM connections").fetchone()[0],0)
            self.assertEqual(post("/admin",action="disable_user",id=2).status_code,302)
            self.assertEqual(student.get("/aula/1").status_code,302)
            self.assertEqual(post("/admin",action="enable_user",id=2).status_code,302)
            self.assertEqual(student.get("/aula/1").status_code,302)
            self.assertEqual(post("/login",student,name="Aluno",password="fixture-456").status_code,302)
            self.assertEqual(student.get("/aula/1").status_code,200)
            self.assertIn("Digite o nome exato",post("/admin",action="delete_user",id=2,
                          confirmation="outro").get_data(as_text=True))
            self.assertEqual(post("/admin",action="delete_user",id=2,confirmation="Aluno").status_code,302)
            self.assertEqual(student.get("/aula/1").status_code,302)
            with closing(sqlite3.connect(data / "biblioteca.sqlite")) as db:
                self.assertEqual(db.execute("SELECT COUNT(*) FROM study WHERE user=2").fetchone()[0],0)
                self.assertEqual(db.execute("SELECT COUNT(*) FROM users WHERE id=2").fetchone()[0],0)
