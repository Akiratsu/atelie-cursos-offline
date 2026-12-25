import asyncio
import io
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from uuid import uuid4

from PIL import Image
import av
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

from backup import backup, restore


class OfflineFlow(unittest.TestCase):
    def test_studio_api_mcp_and_backup(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            data = root / "data"
            data.mkdir(parents=True, exist_ok=True)
            media = data / "arquivos"
            media.mkdir(exist_ok=True)
            os.environ["ATELIER_DATA"] = str(data)

            import app_state
            import catalog
            import services
            import uploads
            import api as api_mod
            from app import app

            for mod in (app_state, services, uploads, api_mod):
                if hasattr(mod, "DATA"):
                    mod.DATA = data
                if hasattr(mod, "MEDIA"):
                    mod.MEDIA = media
            with app.app_context():
                app_state.db().executescript(app_state.SCHEMA)
                catalog.migrate(app_state.db())

            app.testing = True
            client = app.test_client()

            # 1. First-run Root setup & SPA verification
            sess = client.get("/api/auth/session").get_json()
            self.assertTrue(sess["first_run"])
            headers = {"X-CSRF-Token": sess["csrf"]}

            login_res = client.post(
                "/api/auth/login",
                json={"name": "Root", "password": "fixture-123"},
                headers=headers,
            )
            self.assertEqual(login_res.status_code, 200)
            headers = {"X-CSRF-Token": login_res.get_json()["csrf"]}

            spa_html = client.get("/admin").get_data(as_text=True)
            self.assertIn('<div id="root"></div>', spa_html)

            # 2. Formation -> Trail -> Course -> Module
            banner = io.BytesIO()
            Image.new("RGB", (320, 100), "brown").save(banner, "PNG")
            banner.seek(0)
            f_res = client.post(
                "/api/admin/formations",
                data={
                    "title": "Desenho & IA",
                    "category": "especializacao",
                    "description": "Estudos completos.",
                    "formation_cover": (banner, "banner.png"),
                },
                headers=headers,
            )
            self.assertEqual(f_res.status_code, 201)
            fid = f_res.get_json()["id"]

            for variant, dimensions in (("formacao", (1080, 607)), ("formacao-mobile", (607, 1080))):
                with client.get(f"/arquivo/{variant}/{fid}") as resp:
                    self.assertEqual(resp.mimetype, "image/webp")
                    self.assertEqual(Image.open(io.BytesIO(resp.data)).size, dimensions)

            trail_cover = root / "capa-trilha.png"
            Image.new("RGB", (320, 180), "teal").save(trail_cover)
            t_res = client.post(
                "/api/admin/trails",
                data={
                    "formation_id": str(fid),
                    "title": "Fundamentos",
                    "description": "Caminho completo do zero.",
                    "icon": "🚀",
                    "trail_cover_path": f'"{trail_cover}"',
                },
                headers=headers,
            )
            self.assertEqual(t_res.status_code, 201)
            tid = t_res.get_json()["id"]

            espec_portal = client.post(
                "/api/admin/formations",
                json={"title": "Especialização Criativa", "category": "especializacao", "description": "Especialização"},
                headers=headers,
            )
            self.assertEqual(espec_portal.status_code, 201)
            forms_res = client.get("/api/student/formations").get_json()
            self.assertTrue(any(f["category"] == "especializacao" for f in forms_res["formations"]))
            self.assertFalse(any(c["slug"] == "trilha" for c in forms_res["categories"]))

            cover = io.BytesIO()
            Image.new("RGB", (64, 36), "brown").save(cover, "PNG")
            cover.seek(0)
            c_res = client.post(
                "/api/admin/courses",
                data={
                    "title": "Perspectiva",
                    "trail_id": str(tid),
                    "cover": (cover, "capa.png"),
                    "copilot": "Desenhe um cubo.",
                    "copilot_subtitle": "Projeto prático de perspectiva.",
                    "display_mode": "auto",
                    "level": "Iniciante",
                    "badge": "MCP",
                },
                headers=headers,
            )
            self.assertEqual(c_res.status_code, 201)
            cid = c_res.get_json()["id"]

            mod_cover = io.BytesIO()
            Image.new("RGB", (160, 90), "navy").save(mod_cover, "PNG")
            mod_cover.seek(0)
            m1_res = client.post(
                "/api/admin/modules",
                data={
                    "course_id": str(cid),
                    "title": "Traços básicos",
                    "description": "Aprenda a base dos traços.",
                    "copilot": "Pratique linhas paralelas.",
                    "module_cover": (mod_cover, "mod1.png"),
                },
                headers=headers,
            )
            self.assertEqual(m1_res.status_code, 201)
            m1_id = m1_res.get_json()["id"]

            # 1 module in auto mode => should_show_modules is False (direct to lessons!)
            c_view = client.get(f"/api/student/courses/{cid}").get_json()
            self.assertFalse(c_view["course"]["should_show_modules"])

            # Add 2nd module => should_show_modules becomes True!
            m2_res = client.post(
                "/api/admin/modules",
                json={"course_id": cid, "title": "Sombras"},
                headers=headers,
            )
            self.assertEqual(m2_res.status_code, 201)
            m2_id = m2_res.get_json()["id"]
            c_view2 = client.get(f"/api/student/courses/{cid}").get_json()
            self.assertTrue(c_view2["course"]["should_show_modules"])
            self.assertEqual(len(c_view2["modules"]), 2)
            self.assertEqual(c_view2["modules"][0]["description"], "Aprenda a base dos traços.")

            # 3. Lesson with video, Range streaming, transcript, multi-prompts, resources, links, tasks
            frame = Image.new("RGB", (64, 36), "white")
            sample = root / "sample.mp4"
            with av.open(str(sample), "w") as output:
                stream = output.add_stream("mpeg4", rate=24)
                stream.width, stream.height, stream.pix_fmt = 64, 36, "yuv420p"
                output.mux(stream.encode(av.VideoFrame.from_image(frame)))
                output.mux(stream.encode(None))
            video_bytes = sample.read_bytes()

            handout = root / "Exercicio.txt"
            handout.write_text("Exercício de perspectiva com pontos de fuga.", encoding="utf-8")

            prompts_payload = json.dumps([
                {"id": "p1", "title": "Prompt Principal", "content": "Crie um estudo em 2 pontos."},
                {"id": "p2", "title": "Prompt Revisão", "content": "Verifique as linhas paralelas."},
            ])
            l_res = client.post(
                f"/api/admin/courses/{cid}/lessons",
                data={
                    "title": "Linha",
                    "module_id": str(m1_id),
                    "topic": "Introdução",
                    "description": "Comece pelo ponto de fuga.",
                    "duration_minutes": "7",
                    "transcript": "00:00:02.000 --> 00:00:03.000\nExercício de perspectiva.",
                    "prompts": prompts_payload,
                    "resource_links": json.dumps([{"title": "Guia", "url": "https://example.com"}]),
                    "tasks": "Praticar",
                    "video": (io.BytesIO(video_bytes), "sample.mp4"),
                    "assets": (io.BytesIO(handout.read_bytes()), "Exercicio.txt"),
                },
                headers=headers,
            )
            self.assertEqual(l_res.status_code, 201)
            lid = l_res.get_json()["id"]

            # Verify topic, level, badge, and resource size_bytes in student lesson
            st_detail = client.get(f"/api/student/lessons/{lid}").get_json()
            self.assertEqual(st_detail["lesson"]["topic"], "Introdução")
            self.assertEqual(st_detail["lesson"]["resources"][0]["size_bytes"], len(handout.read_bytes()))
            lib_res = client.get(f"/api/student/library?formation_id={fid}").get_json()
            self.assertEqual(lib_res["courses"][0]["level"], "Iniciante")
            self.assertEqual(lib_res["courses"][0]["badge"], "MCP")
            self.assertTrue(lib_res["courses"][0]["should_show_modules"])
            self.assertEqual(lib_res["courses"][0]["resume_lesson_id"], lid)

            # Inner module management (add, reorder, rename, assign lesson, student search)
            t_add = client.post(
                f"/api/admin/modules/{m1_id}/topics",
                json={"action": "add", "title": "Entendendo o MCP"},
                headers=headers,
            )
            self.assertEqual(t_add.status_code, 201)
            self.assertIn("Entendendo o MCP", t_add.get_json()["topics"])

            t_reord = client.post(
                f"/api/admin/modules/{m1_id}/topics",
                json={"action": "reorder", "topics": ["Entendendo o MCP", "Introdução"]},
                headers=headers,
            )
            self.assertEqual(t_reord.get_json()["topics"][:2], ["Entendendo o MCP", "Introdução"])

            t_ren = client.post(
                f"/api/admin/modules/{m1_id}/rename-topic",
                json={"old_topic": "Entendendo o MCP", "new_topic": "MCP na Prática"},
                headers=headers,
            )
            self.assertIn("MCP na Prática", t_ren.get_json()["topics"])

            self.assertEqual(
                client.patch(
                    f"/api/admin/lessons/{lid}/topic",
                    json={"topic": "MCP na Prática"},
                    headers=headers,
                ).status_code,
                200,
            )
            st_updated = client.get(f"/api/student/lessons/{lid}").get_json()
            self.assertEqual(st_updated["lesson"]["topic"], "MCP na Prática")
            self.assertEqual(st_updated["module_topics"], ["MCP na Prática", "Introdução"])

            c_after = client.get(f"/api/student/courses/{cid}").get_json()
            self.assertEqual(c_after["resume_module_id"], m1_id)
            self.assertEqual(c_after["modules"][0]["topic_count"], 2)

            search_res = client.get("/api/student/search?q=MCP").get_json()
            self.assertTrue(any(item["id"] == lid for item in search_res["lessons"]))
            search_course = client.get("/api/student/search?q=Perspectiva").get_json()
            self.assertEqual(search_course["courses"][0]["resume_lesson_id"], lid)

            # Range video streaming & SRT->VTT subtitle serving
            with client.get(f"/arquivo/video/{lid}", headers={"Range": "bytes=2-4"}) as resp:
                self.assertEqual(resp.status_code, 206)
                self.assertEqual(resp.data, video_bytes[2:5])
            with client.get(f"/aula/{lid}/legendas.vtt") as vtt_resp:
                self.assertEqual(vtt_resp.status_code, 200)
                self.assertIn("text/vtt", vtt_resp.mimetype)
                self.assertIn("WEBVTT", vtt_resp.get_data(as_text=True))

            # Admin settings for transcript copy format & auto captions
            set_res = client.patch(
                "/api/admin/settings",
                json={"transcript_copy_format": "srt", "auto_captions": False},
                headers=headers,
            )
            self.assertEqual(set_res.status_code, 200)
            sess_prefs = client.get("/api/auth/session").get_json()["preferences"]
            self.assertEqual(sess_prefs["transcript_copy_format"], "srt")
            self.assertFalse(sess_prefs["auto_captions"])

            # 4. Student permissions, study isolation, XP deduplication
            u_res = client.post(
                "/api/admin/users",
                json={"name": "Aluno", "password": "fixture-456"},
                headers=headers,
            )
            self.assertEqual(u_res.status_code, 201)
            student_id = u_res.get_json()["id"]

            student = app.test_client()
            st_sess = student.get("/api/auth/session").get_json()
            st_login = student.post(
                "/api/auth/login",
                json={"name": "Aluno", "password": "fixture-456"},
                headers={"X-CSRF-Token": st_sess["csrf"]},
            )
            self.assertEqual(st_login.status_code, 200)
            st_headers = {"X-CSRF-Token": st_login.get_json()["csrf"]}

            # Before enrollment => 404
            self.assertEqual(student.get(f"/aula/{lid}").status_code, 404)
            self.assertEqual(student.get(f"/api/student/lessons/{lid}").status_code, 404)

            # Enroll student => 200
            self.assertEqual(
                client.post(
                    "/api/admin/enrollments",
                    json={"user_id": student_id, "course_id": cid, "enrolled": True},
                    headers=headers,
                ).status_code,
                200,
            )
            self.assertEqual(student.get(f"/aula/{lid}").status_code, 200)

            # Archive & restore formation
            self.assertEqual(
                client.post(f"/api/admin/formations/{fid}/archive", headers=headers).status_code,
                200,
            )
            self.assertEqual(student.get(f"/aula/{lid}").status_code, 404)
            self.assertEqual(
                client.post(f"/api/admin/formations/{fid}/restore", headers=headers).status_code,
                200,
            )
            self.assertEqual(student.get(f"/aula/{lid}").status_code, 200)

            # XP deduplication & notes isolation
            for _ in range(2):
                student.post(
                    f"/api/student/lessons/{lid}/study",
                    json={"action": "done"},
                    headers=st_headers,
                )
                student.post(
                    f"/api/student/lessons/{lid}/study",
                    json={"action": "tasks", "tasks": ["0"]},
                    headers=st_headers,
                )
            prog = student.get("/api/student/progress").get_json()
            self.assertEqual(prog["stats"]["xp"], 30)

            # Undo completion ("undone") removes done & lesson XP, then re-completing restores it
            undone_res = student.post(
                f"/api/student/lessons/{lid}/study",
                json={"action": "undone"},
                headers=st_headers,
            ).get_json()
            self.assertFalse(undone_res["done"])
            self.assertEqual(undone_res["stats"]["xp"], 10)
            redone_res = student.post(
                f"/api/student/lessons/{lid}/study",
                json={"action": "done"},
                headers=st_headers,
            ).get_json()
            self.assertTrue(redone_res["done"])
            self.assertEqual(redone_res["stats"]["xp"], 30)

            # Platform menu links & E-books management
            lnk_res = client.post(
                "/api/admin/platform-resources",
                json={"kind": "link", "title": "Grupo VIP", "url": "https://example.com/grupo", "icon": "message"},
                headers=headers,
            )
            self.assertEqual(lnk_res.status_code, 201)
            ebk_res = client.post(
                "/api/admin/platform-resources",
                data={
                    "kind": "ebook",
                    "title": "Guia Prático PDF",
                    "description": "Leitura offline",
                    "file": (io.BytesIO(b"%PDF-1.4\n%test"), "guia.pdf"),
                },
                headers=headers,
            )
            self.assertEqual(ebk_res.status_code, 201)
            ebk_id = ebk_res.get_json()["id"]
            st_res_list = student.get("/api/student/platform-resources").get_json()["items"]
            self.assertEqual(len(st_res_list), 2)
            with student.get(f"/arquivo/plataforma-recurso/{ebk_id}") as pdf_resp:
                self.assertEqual(pdf_resp.status_code, 200)
                self.assertIn(b"%PDF-1.4", pdf_resp.data)

            # 5. Real MCP stdio connector test (including ler_aula & ler_recurso)
            prof_res = student.post(
                "/api/student/profile",
                json={"name": "Teste MCP", "course_ids": [cid]},
                headers=st_headers,
            ).get_json()
            setup = json.loads(prof_res["config"])["mcpServers"]["atelie"]

            async def verify_connector():
                params = StdioServerParameters(
                    command=sys.executable, args=setup["args"], env=setup["env"]
                )
                async with stdio_client(params) as (reader, writer), ClientSession(reader, writer) as session:
                    await session.initialize()
                    proj = await session.call_tool(
                        "preparar_projeto", {"curso": cid, "objetivo": "perspectiva"}
                    )
                    self.assertFalse(proj.isError)
                    self.assertIn("cubo", str(proj))
                    self.assertIn("linhas paralelas", str(proj))

                    lesson_res = await session.call_tool("ler_aula", {"aula": lid})
                    self.assertFalse(lesson_res.isError)
                    self.assertIn("Prompt Principal", str(lesson_res))

                    cop_res = await session.call_tool("obter_copiloto", {"curso": cid, "modulo": m1_id})
                    self.assertFalse(cop_res.isError)
                    self.assertIn("linhas paralelas", str(cop_res))

                    res_read = await session.call_tool("ler_recurso", {"recurso_id": 1})
                    self.assertFalse(res_read.isError)
                    self.assertIn("pontos de fuga", str(res_read))

                    # Revoke connection
                    student.post(
                        "/api/student/profile",
                        json={"action": "revoke", "id": 1},
                        headers=st_headers,
                    )
                    revoked = await session.call_tool("listar_cursos")
                    self.assertTrue(revoked.isError)

            asyncio.run(verify_connector())

            # 5b. AI Cover Generator (settings masking, preview, plan, generate-target)
            img_cfg = client.patch(
                "/api/admin/settings",
                json={
                    "image_provider": "local_pillow",
                    "image_style": "cyber_ai",
                    "image_api_key": "secret-demo-key",
                },
                headers=headers,
            )
            self.assertEqual(img_cfg.status_code, 200)
            cfg_res = client.get("/api/admin/settings", headers=headers)
            self.assertEqual(cfg_res.status_code, 200)
            cfg_json = cfg_res.get_json()["image_settings"]
            self.assertEqual(cfg_json["image_provider"], "local_pillow")
            self.assertEqual(cfg_json["image_style"], "cyber_ai")
            self.assertTrue(cfg_json["image_api_key_set"])
            self.assertNotIn("secret-demo-key", cfg_res.get_data(as_text=True))

            prev_res = client.post(
                "/api/admin/covers/preview",
                json={
                    "title": "Curso IA",
                    "kind": "course",
                    "orientation": "portrait",
                    "provider": "local_pillow",
                },
                headers=headers,
            )
            self.assertEqual(prev_res.status_code, 200)
            self.assertTrue(prev_res.get_json()["data_url"].startswith("data:image/webp;base64,"))

            plan_miss = client.get(
                f"/api/admin/covers/plan?scope=course&id={cid}&only_missing=1",
                headers=headers,
            )
            self.assertEqual(plan_miss.status_code, 200)
            miss_mods = [it["target_id"] for it in plan_miss.get_json()["items"] if it["kind"] == "module"]
            self.assertIn(m2_id, miss_mods)
            self.assertNotIn(m1_id, miss_mods)

            plan_all = client.get(
                f"/api/admin/covers/plan?scope=course&id={cid}&only_missing=0",
                headers=headers,
            )
            all_mods = [it["target_id"] for it in plan_all.get_json()["items"] if it["kind"] == "module"]
            self.assertIn(m1_id, all_mods)
            self.assertIn(m2_id, all_mods)

            gen_mod = client.post(
                "/api/admin/covers/generate-target",
                json={
                    "kind": "module",
                    "target_id": m2_id,
                    "field": "cover",
                    "provider": "local_pillow",
                },
                headers=headers,
            )
            self.assertEqual(gen_mod.status_code, 200)
            with client.get(f"/arquivo/modulo-capa/{m2_id}") as gen_img_resp:
                self.assertEqual(gen_img_resp.status_code, 200)
                self.assertEqual(gen_img_resp.content_type, "image/webp")
                with Image.open(io.BytesIO(gen_img_resp.data)) as parsed_img:
                    self.assertEqual(parsed_img.size, (1080, 607))

            # 6. Backup & Restore
            archive = root / "backup.zip"
            backup(data, archive)
            restored = root / "restored"
            restore(archive, restored)
            with closing(sqlite3.connect(restored / "biblioteca.sqlite")) as db:
                restored_video = Path(
                    db.execute("SELECT video FROM lessons WHERE id=?", (lid,)).fetchone()[0]
                )
                self.assertEqual(restored_video.read_bytes(), video_bytes)
                self.assertEqual(db.execute("SELECT COUNT(*) FROM connections").fetchone()[0], 0)
                self.assertEqual(
                    db.execute("SELECT COUNT(*) FROM platform_settings WHERE key='image_api_key'").fetchone()[0],
                    0,
                )

            # 7. Root self-account update & idempotent upload queue
            upd_root = client.patch(
                "/api/admin/account",
                json={"name": "RootAdmin", "current_password": "fixture-123"},
                headers=headers,
            )
            self.assertEqual(upd_root.status_code, 200)
            self.assertEqual(upd_root.get_json()["user"]["name"], "RootAdmin")

            token = "45a9dac3-2ffc-42f3-83b7-2d37a007c414"
            q1 = client.post(
                f"/api/admin/courses/{cid}/upload-queue",
                data={
                    "token": token,
                    "title": "Aula em lote",
                    "destination": f"id:{m1_id}",
                    "video": (io.BytesIO(video_bytes), "valido.mp4"),
                },
                headers=headers,
            )
            self.assertEqual(q1.status_code, 201)
            q2 = client.post(
                f"/api/admin/courses/{cid}/upload-queue",
                data={
                    "token": token,
                    "title": "Aula em lote",
                    "destination": f"id:{m1_id}",
                    "video": (io.BytesIO(video_bytes), "valido.mp4"),
                },
                headers=headers,
            )
            self.assertEqual(q2.status_code, 200)
            self.assertEqual(q1.get_json(), q2.get_json())

            # 8. Bulk 1-click folder scan & import (natural order, .pt-BR.srt, 2-level module/topic split)
            bulk_dir = root / "Curso Completo IA"
            mod_intro = bulk_dir / "01 Intro"
            mod_adv_topic = bulk_dir / "02 Avancado" / "03 Topico"
            mod_intro.mkdir(parents=True)
            mod_adv_topic.mkdir(parents=True)
            (mod_intro / "1 Aula.mp4").write_bytes(video_bytes)
            (mod_intro / "subs" / "English").mkdir(parents=True)
            (mod_intro / "subs" / "1 Aula.srt").write_text(
                "1\n00:00:00,000 --> 00:00:01,500\nLegenda na pasta subs\n",
                encoding="utf-8",
            )
            (mod_intro / "2 Aula.mp4").write_bytes(video_bytes)
            (mod_intro / "2 Aula.pt-BR.srt").write_text(
                "1\n00:00:00,000 --> 00:00:01,500\nLegenda natural aula 2\n",
                encoding="utf-8",
            )
            (mod_intro / "10 Aula.mp4").write_bytes(video_bytes)
            (mod_intro / "subs" / "English" / "10 Aula.en.vtt").write_text(
                "WEBVTT\n\n00:00:00.000 --> 00:00:01.500\nEnglish VTT in subs\n",
                encoding="utf-8",
            )
            (mod_adv_topic / "01 MCP.mp4").write_bytes(video_bytes)
            (bulk_dir / "subs").mkdir(parents=True)
            (bulk_dir / "subs" / "01 MCP.srt").write_text(
                "1\n00:00:00,000 --> 00:00:01,500\nLegenda na raiz subs\n",
                encoding="utf-8",
            )

            scan_res = client.post(
                "/api/admin/courses/scan-folder",
                json={"folder": f'"{bulk_dir}"', "nested_mode": "split"},
                headers=headers,
            )
            self.assertEqual(scan_res.status_code, 200)
            scanned = scan_res.get_json()["items"]
            self.assertEqual(
                [it["title"] for it in scanned],
                ["1 Aula", "2 Aula", "10 Aula", "01 MCP"],
            )
            self.assertTrue(all(it["has_transcript_file"] for it in scanned))
            self.assertEqual(
                [it["transcript_name"] for it in scanned],
                ["1 Aula.srt", "2 Aula.pt-BR.srt", "10 Aula.en.vtt", "01 MCP.srt"],
            )
            self.assertEqual(scanned[3]["module"], "02 Avancado")
            self.assertEqual(scanned[3]["topic"], "03 Topico")

            bulk_res = client.post(
                "/api/admin/courses/import-folder",
                json={"folder": str(bulk_dir), "trail_id": tid, "nested_mode": "split"},
                headers=headers,
            )
            self.assertEqual(bulk_res.status_code, 201)
            bulk_cid = bulk_res.get_json()["course_id"]
            self.assertEqual(bulk_res.get_json()["imported"], 4)
            bulk_view = client.get(f"/api/student/courses/{bulk_cid}").get_json()
            self.assertEqual(bulk_view["course"]["title"], "Curso Completo IA")
            self.assertEqual([m["title"] for m in bulk_view["modules"]], ["01 Intro", "02 Avancado"])
            self.assertEqual([l["title"] for l in bulk_view["lessons"][:3]], ["1 Aula", "2 Aula", "10 Aula"])
            self.assertEqual(bulk_view["modules"][1]["topic_count"], 1)
            bulk_admin = client.get(f"/api/admin/courses/{bulk_cid}", headers=headers).get_json()
            self.assertEqual(bulk_admin["modules"][1]["topics"], ["03 Topico"])
            self.assertEqual(bulk_admin["lessons"][3]["topic"], "03 Topico")
            aula1_id = bulk_view["lessons"][0]["id"]
            with client.get(f"/aula/{aula1_id}/legendas.vtt") as vtt_subs:
                self.assertEqual(vtt_subs.status_code, 200)
                self.assertIn(b"Legenda na pasta subs", vtt_subs.data)
            aula2_id = bulk_view["lessons"][1]["id"]
            with client.get(f"/aula/{aula2_id}/legendas.vtt") as vtt_bulk:
                self.assertEqual(vtt_bulk.status_code, 200)
                self.assertIn(b"Legenda natural aula 2", vtt_bulk.data)

            # Same folder with nested_mode='internal' => single session ('Aulas'), subfolders as internal topics, direct player!
            int_res = client.post(
                "/api/admin/courses/import-folder",
                json={"folder": str(bulk_dir), "trail_id": tid, "nested_mode": "internal", "session_title": "Aulas"},
                headers=headers,
            )
            self.assertEqual(int_res.status_code, 201)
            int_cid = int_res.get_json()["course_id"]
            int_view = client.get(f"/api/student/courses/{int_cid}").get_json()
            self.assertFalse(int_view["course"]["should_show_modules"])
            self.assertEqual([m["title"] for m in int_view["modules"]], ["Aulas"])
            int_admin = client.get(f"/api/admin/courses/{int_cid}", headers=headers).get_json()
            self.assertEqual(int_admin["modules"][0]["topics"], ["01 Intro", "02 Avancado / 03 Topico"])

            # Import folder directly into an existing Session 2 (`target_module_id`) and a brand-new Session 3 (`new_session_title`)
            s2_mod = client.post(
                "/api/admin/modules",
                json={"course_id": int_cid, "title": "Sessão 2: Fundamentos"},
                headers=headers,
            ).get_json()["id"]
            s2_imp = client.post(
                "/api/admin/courses/import-folder",
                json={"course_id": int_cid, "target_module_id": s2_mod, "folder": str(bulk_dir)},
                headers=headers,
            )
            self.assertEqual(s2_imp.status_code, 201)
            s3_imp = client.post(
                "/api/admin/courses/import-folder",
                json={"course_id": int_cid, "new_session_title": "Sessão 3: Bônus", "folder": str(bulk_dir)},
                headers=headers,
            )
            self.assertEqual(s3_imp.status_code, 201)
            int_after = client.get(f"/api/admin/courses/{int_cid}", headers=headers).get_json()
            self.assertEqual(
                [m["title"] for m in int_after["modules"]],
                ["Aulas", "Sessão 2: Fundamentos", "Sessão 3: Bônus"],
            )
            self.assertEqual(int_after["modules"][1]["topics"], ["01 Intro", "02 Avancado / 03 Topico"])
            self.assertEqual(int_after["modules"][2]["topics"], ["01 Intro", "02 Avancado / 03 Topico"])
            self.assertEqual(len(int_after["lessons"]), 12)

            # 9. Custom portal_categories, N:N Guided Trilhas (kind='trilha'), trail_courses & sequential locks
            cat_res = client.post(
                "/api/admin/categories",
                json={"label": "Masterclasses IA"},
                headers=headers,
            )
            self.assertEqual(cat_res.status_code, 201)
            cat_id = cat_res.get_json()["id"]
            self.assertEqual(cat_res.get_json()["slug"], "masterclasses_ia")
            cats = client.get("/api/admin/categories", headers=headers).get_json()["items"]
            self.assertNotIn("trilha", [c["slug"] for c in cats])
            self.assertEqual(
                client.post("/api/admin/categories", json={"label": "Trilha"}, headers=headers).status_code,
                400,
            )
            sys_cat = next(c for c in cats if c["is_system"])
            self.assertEqual(client.delete(f"/api/admin/categories/{sys_cat['id']}", headers=headers).status_code, 400)

            mc_form = client.post(
                "/api/admin/formations",
                json={"title": "Masterclasses Semanais", "category": "masterclasses_ia"},
                headers=headers,
            )
            self.assertEqual(mc_form.status_code, 201)
            mc_fid = mc_form.get_json()["id"]

            vibe_form = client.post(
                "/api/admin/formations",
                json={"title": "Formação Vibe Coding", "category": "formacao"},
                headers=headers,
            )
            self.assertEqual(vibe_form.status_code, 201)
            vibe_fid = vibe_form.get_json()["id"]

            gt_res = client.post(
                "/api/admin/trails",
                json={
                    "title": "Quero criar meu SaaS / Micro-SaaS",
                    "description": "Caminho guiado do zero ao deploy",
                    "icon": "🚀",
                    "kind": "trilha",
                    "lock_progression": True,
                    "formation_ids": [fid, vibe_fid],
                },
                headers=headers,
            )
            self.assertEqual(gt_res.status_code, 201)
            gt_id = gt_res.get_json()["id"]

            sec1_res = client.post(
                "/api/admin/trail-sections",
                json={"trail_id": gt_id, "title": "Comece por aqui"},
                headers=headers,
            )
            self.assertEqual(sec1_res.status_code, 201)
            sec1_id = sec1_res.get_json()["id"]

            sec2_res = client.post(
                "/api/admin/trail-sections",
                json={"trail_id": gt_id, "title": "Agentes Conversacionais em 5min"},
                headers=headers,
            )
            self.assertEqual(sec2_res.status_code, 201)
            sec2_id = sec2_res.get_json()["id"]

            # Link existing course `cid` as Step 1 and create dedicated Step 2 inside Guided Trilha
            link_res = client.post(
                f"/api/admin/trails/{gt_id}/courses",
                json={"action": "add", "course_id": cid, "section_id": sec1_id},
                headers=headers,
            )
            self.assertEqual(link_res.status_code, 201)

            step2_res = client.post(
                "/api/admin/courses",
                json={"title": "Agente de Suporte", "trail_id": gt_id, "trail_section_id": sec2_id},
                headers=headers,
            )
            self.assertEqual(step2_res.status_code, 201)
            step2_cid = step2_res.get_json()["id"]

            # Student formations portal lists categories & shared Guided Trilha
            st_forms = client.get("/api/student/formations").get_json()
            self.assertTrue(any(c["slug"] == "masterclasses_ia" for c in st_forms["categories"]))
            gt_summary = next(t for t in st_forms["guided_trails"] if t["id"] == gt_id)
            self.assertEqual(gt_summary["formation_ids"], [fid, vibe_fid])
            self.assertEqual(gt_summary["steps"], 2)

            # Structural separation check: Formation home lists Guided Trilha ONLY under `trails`, NOT its dedicated course inside `courses`
            lib_f1 = client.get(f"/api/student/library?formation_id={fid}").get_json()
            self.assertEqual([t["id"] for t in lib_f1["trails"]], [gt_id])
            self.assertIn(cid, [c["id"] for c in lib_f1["courses"]])
            self.assertNotIn(step2_cid, [c["id"] for c in lib_f1["courses"]])

            lib_vibe = client.get(f"/api/student/library?formation_id={vibe_fid}").get_json()
            self.assertEqual([t["id"] for t in lib_vibe["trails"]], [gt_id])

            # Group / VER TUDO route check (/grupo/<id> & ?group_id=<id> auto-resolves parent formation)
            self.assertEqual(client.get(f"/grupo/{tid}").status_code, 200)
            grp_lib = client.get(f"/api/student/library?group_id={tid}").get_json()
            self.assertEqual(grp_lib["current_formation"]["id"], fid)
            self.assertIn(cid, [c["id"] for c in grp_lib["courses"]])

            # Sequential lock check on /trilha/:id
            gt_lib = client.get(f"/api/student/library?trail_id={gt_id}").get_json()
            self.assertEqual([c["id"] for c in gt_lib["courses"]], [cid, step2_cid])
            self.assertEqual(gt_lib["trail_page"]["linked_formations"][0]["id"], fid)
            self.assertFalse(gt_lib["courses"][0]["locked"])
            self.assertTrue(gt_lib["courses"][1]["locked"])

            # Mark all lessons of step 1 (`cid`) done -> step 2 unlocks
            cid_detail = client.get(f"/api/student/courses/{cid}").get_json()
            for lesson in cid_detail["lessons"]:
                done_res = client.post(
                    f"/api/student/lessons/{lesson['id']}/study",
                    json={"action": "done"},
                    headers=headers,
                )
                self.assertEqual(done_res.status_code, 200)
            gt_lib_unlocked = client.get(f"/api/student/library?trail_id={gt_id}").get_json()
            self.assertFalse(gt_lib_unlocked["courses"][1]["locked"])

            # Unlink cid before deleting custom items; delete custom category resets mc_form to 'formacao'
            self.assertEqual(
                client.post(
                    f"/api/admin/trails/{gt_id}/courses",
                    json={"action": "remove", "course_id": cid},
                    headers=headers,
                ).status_code,
                200,
            )
            self.assertEqual(client.delete(f"/api/admin/categories/{cat_id}", headers=headers).status_code, 200)
            self.assertEqual(client.delete(f"/api/admin/trails/{gt_id}", headers=headers).status_code, 200)
            self.assertEqual(client.delete(f"/api/admin/formations/{mc_fid}", headers=headers).status_code, 200)
            self.assertEqual(client.delete(f"/api/admin/formations/{vibe_fid}", headers=headers).status_code, 200)

            # Clean delete cascade & FK check
            self.assertEqual(client.delete(f"/api/admin/courses/{int_cid}", headers=headers).status_code, 200)
            self.assertEqual(client.delete(f"/api/admin/courses/{bulk_cid}", headers=headers).status_code, 200)
            self.assertEqual(client.delete(f"/api/admin/courses/{cid}", headers=headers).status_code, 200)
            with closing(sqlite3.connect(data / "biblioteca.sqlite")) as db:
                self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])



class FilesystemTruthFlow(unittest.TestCase):
    def _make_sample_video_bytes(self, root: Path) -> bytes:
        frame = Image.new("RGB", (64, 36), "navy")
        sample = root / "_sample_src.mp4"
        with av.open(str(sample), "w") as output:
            stream = output.add_stream("mpeg4", rate=24)
            stream.width, stream.height, stream.pix_fmt = 64, 36, "yuv420p"
            output.mux(stream.encode(av.VideoFrame.from_image(frame)))
            output.mux(stream.encode(None))
        return sample.read_bytes()

    def _boot_client(self, data: Path):
        import app_state
        import catalog
        import services
        import uploads
        import api as api_mod
        from app import app

        media = data / "arquivos"
        media.mkdir(parents=True, exist_ok=True)
        os.environ["ATELIER_DATA"] = str(data)
        os.environ["ATELIER_DISABLE_DEBOUNCE"] = "1"
        for mod in (app_state, services, uploads, api_mod):
            if hasattr(mod, "DATA"):
                mod.DATA = data
            if hasattr(mod, "MEDIA"):
                mod.MEDIA = media
        with app.app_context():
            app_state.db().executescript(app_state.SCHEMA)
            catalog.migrate(app_state.db())
        app.testing = True
        client = app.test_client()
        sess = client.get("/api/auth/session").get_json()
        headers = {"X-CSRF-Token": sess["csrf"]}
        login_res = client.post(
            "/api/auth/login",
            json={"name": "Root", "password": "fixture-123"},
            headers=headers,
        )
        self.assertEqual(login_res.status_code, 200)
        return app, client, {"X-CSRF-Token": login_res.get_json()["csrf"]}

    def test_acervo_import_physical_reorders_rollback_and_idempotent_restore(self):
        from unittest.mock import patch
        import fs_sync

        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            video_bytes = self._make_sample_video_bytes(root)

            # Build realistic Acervo tree on disk
            acervo = root / "Acervo"
            f1 = acervo / "01 - Formacao IA"
            c1 = f1 / "01 - Curso API"
            c1.mkdir(parents=True)
            (c1 / "01 - Intro.mp4").write_bytes(video_bytes)
            (c1 / "01 - Intro.pt.vtt").write_text("WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nOla Intro\n", encoding="utf-8")
            (c1 / "01 - Intro.rar").write_bytes(b"Rar!intro")
            (c1 / "01 - Intro.zip").write_bytes(b"PKintro")
            (c1 / "01 - Intro.pdf").write_bytes(b"%PDF-1.4 intro")
            res_sub = c1 / "01 - Intro - Recursos"
            res_sub.mkdir()
            (res_sub / "guia_extra.docx").write_bytes(b"docx-content")

            (c1 / "02 - Setup.mp4").write_bytes(video_bytes)
            (c1 / "10 - Deploy.mp4").write_bytes(video_bytes)
            (c1 / "10 - Deploy.pt.srt").write_text("1\n00:00:00,000 --> 00:00:01,000\nDeploy leg\n", encoding="utf-8")
            (c1 / "10 - Deploy.7z").write_bytes(b"7z-deploy")

            c2 = f1 / "02 - Curso Agentes"
            (c2 / "01 - Modulo Base").mkdir(parents=True)
            (c2 / "01 - Modulo Base" / "01 - Conceito.mp4").write_bytes(video_bytes)
            (c2 / "02 - Modulo Avancado").mkdir(parents=True)
            (c2 / "02 - Modulo Avancado" / "01 - Pratica.mp4").write_bytes(video_bytes)

            f2 = acervo / "02 - Formacao Design"
            c3 = f2 / "01 - Curso Pintura"
            c3.mkdir(parents=True)
            (c3 / "01 - Luz.mp4").write_bytes(video_bytes)

            data1 = root / "data1"
            data1.mkdir()
            _app, client, headers = self._boot_client(data1)

            # 1. Scan & import full Acervo (explicit scope for raw unmanifested tree, auto once manifests exist)
            scan_res = client.post(
                "/api/admin/courses/scan-folder",
                json={"folder": str(acervo), "scope": "acervo"},
                headers=headers,
            ).get_json()
            self.assertEqual(scan_res["detected_scope"], "acervo")
            self.assertEqual(scan_res["summary"]["formations"], 2)
            self.assertEqual(scan_res["summary"]["courses"], 3)
            self.assertEqual(scan_res["summary"]["attachments"], 5)

            imp_res = client.post(
                "/api/admin/courses/import-folder",
                json={"folder": str(acervo), "scope": "acervo"},
                headers=headers,
            )
            self.assertEqual(imp_res.status_code, 201)
            self.assertEqual(imp_res.get_json()["formations_restored"], 2)
            self.assertEqual(imp_res.get_json()["courses_restored"], 3)

            cat = client.get("/api/admin/catalog", headers=headers).get_json()
            form_titles = [f["title"] for f in cat["formations"] if f["title"] != "Minha biblioteca"]
            self.assertEqual(form_titles, ["Formacao IA", "Formacao Design"])
            f1_id = next(f["id"] for f in cat["formations"] if f["title"] == "Formacao IA")
            f2_id = next(f["id"] for f in cat["formations"] if f["title"] == "Formacao Design")

            c1_id = next(c["id"] for c in cat["courses"] if c["title"] == "Curso API")
            c2_id = next(c["id"] for c in cat["courses"] if c["title"] == "Curso Agentes")

            c1_detail = client.get(f"/api/admin/courses/{c1_id}", headers=headers).get_json()
            self.assertEqual([l["title"] for l in c1_detail["lessons"]], ["Intro", "Setup", "Deploy"])
            intro_lesson = c1_detail["lessons"][0]
            setup_lesson = c1_detail["lessons"][1]
            deploy_lesson = c1_detail["lessons"][2]
            self.assertEqual(
                {r["title"] for r in intro_lesson["resources"]},
                {"01 - Intro.rar", "01 - Intro.zip", "01 - Intro.pdf", "guia_extra.docx"},
            )

            # 2. Edit clean title, links (with description), prompts, manual attachment into lesson folder & student progress
            self.assertEqual(
                client.patch(
                    f"/api/admin/lessons/{intro_lesson['id']}",
                    data={
                        "title": "Introdução Completa",
                        "description": "Resumo da aula",
                        "prompts": json.dumps([{"id": "p1", "title": "Prompt", "content": "Execute API"}]),
                        "resource_links": json.dumps([{"title": "Docs", "url": "https://example.com", "description": "Ref oficial"}]),
                        "tasks": "Testar endpoint",
                    },
                    headers=headers,
                ).status_code,
                200,
            )
            add_att = client.post(
                f"/api/admin/lessons/{intro_lesson['id']}/resources",
                data={"assets": (io.BytesIO(b"Rar!extra"), "material_extra.rar")},
                headers=headers,
            )
            self.assertEqual(add_att.status_code, 201)
            self.assertTrue((c1 / "01 - Intro - material_extra.rar").is_file())

            c2_detail = client.get(f"/api/admin/courses/{c2_id}", headers=headers).get_json()
            c2_m1, c2_m2 = c2_detail["modules"][0], c2_detail["modules"][1]
            self.assertEqual(
                client.patch(
                    f"/api/admin/modules/{c2_m1['id']}",
                    json={"copilot": "Copiloto Modulo Base", "copilot_subtitle": "Guia IA"},
                    headers=headers,
                ).status_code,
                200,
            )

            self.assertEqual(
                client.post(
                    f"/api/student/lessons/{intro_lesson['id']}/study",
                    json={"action": "done"},
                    headers=headers,
                ).status_code,
                200,
            )
            self.assertEqual(
                client.post(
                    f"/api/student/lessons/{intro_lesson['id']}/study",
                    json={"action": "position", "position": 42.5},
                    headers=headers,
                ).status_code,
                200,
            )
            self.assertEqual(
                client.post(
                    f"/api/student/lessons/{intro_lesson['id']}/study",
                    json={"action": "notes", "note": "Anotação importante"},
                    headers=headers,
                ).status_code,
                200,
            )

            # 3. PermissionError rollback check during lesson reorder
            real_rename = os.rename
            calls = {"n": 0}

            def failing_rename(src, dst):
                calls["n"] += 1
                if calls["n"] == 2:
                    raise PermissionError("Locked by player")
                return real_rename(src, dst)

            with patch("fs_sync.os.rename", side_effect=failing_rename):
                fail_res = client.post(
                    "/api/admin/lessons/reorder",
                    json={
                        "module_id": c1_detail["modules"][0]["id"],
                        "ordered_ids": [deploy_lesson["id"], intro_lesson["id"], setup_lesson["id"]],
                    },
                    headers=headers,
                )
            self.assertEqual(fail_res.status_code, 423)
            self.assertIn("em uso", fail_res.get_json()["error"])
            self.assertTrue((c1 / "01 - Intro.mp4").is_file())
            self.assertTrue((c1 / "10 - Deploy.mp4").is_file())

            # 4. Physical reorder of Lessons ([Deploy, Intro, Setup]) -> siblings renamed!
            reord_l = client.post(
                "/api/admin/lessons/reorder",
                json={
                    "module_id": c1_detail["modules"][0]["id"],
                    "ordered_ids": [deploy_lesson["id"], intro_lesson["id"], setup_lesson["id"]],
                },
                headers=headers,
            )
            self.assertEqual(reord_l.status_code, 200)
            self.assertTrue((c1 / "01 - Deploy.mp4").is_file())
            self.assertTrue((c1 / "01 - Deploy.pt.srt").is_file())
            self.assertTrue((c1 / "01 - Deploy.7z").is_file())
            self.assertTrue((c1 / "02 - Intro.mp4").is_file())
            self.assertTrue((c1 / "02 - Intro.pt.vtt").is_file())
            self.assertTrue((c1 / "02 - Intro.rar").is_file())
            self.assertTrue((c1 / "02 - Intro.zip").is_file())
            self.assertTrue((c1 / "02 - Intro.pdf").is_file())
            self.assertTrue((c1 / "02 - Intro - material_extra.rar").is_file())
            self.assertTrue((c1 / "02 - Intro - Recursos" / "guia_extra.docx").is_file())
            self.assertTrue((c1 / "03 - Setup.mp4").is_file())

            # Clean titles preserved!
            c1_after = client.get(f"/api/admin/courses/{c1_id}", headers=headers).get_json()
            self.assertEqual(
                [l["title"] for l in c1_after["lessons"]],
                ["Deploy", "Introdução Completa", "Setup"],
            )

            # 5. Physical reorder of Modules, Courses, and Formations
            self.assertEqual(
                client.post(
                    "/api/admin/modules/reorder",
                    json={"ordered_ids": [c2_m2["id"], c2_m1["id"]]},
                    headers=headers,
                ).status_code,
                200,
            )
            self.assertTrue((c2 / "01 - Modulo Avancado" / "01 - Pratica.mp4").is_file())
            self.assertTrue((c2 / "02 - Modulo Base" / "01 - Conceito.mp4").is_file())

            self.assertEqual(
                client.post(
                    "/api/admin/courses/reorder",
                    json={"ordered_ids": [c2_id, c1_id]},
                    headers=headers,
                ).status_code,
                200,
            )
            c1_new_dir = f1 / "02 - Curso API"
            c2_new_dir = f1 / "01 - Curso Agentes"
            self.assertTrue((c1_new_dir / "_curso_meta.json").is_file())
            self.assertTrue((c2_new_dir / "_curso_meta.json").is_file())

            self.assertEqual(
                client.post(
                    "/api/admin/formations/reorder",
                    json={"ordered_ids": [f2_id, f1_id]},
                    headers=headers,
                ).status_code,
                200,
            )
            f2_new_dir = acervo / "01 - Formacao Design"
            f1_new_dir = acervo / "02 - Formacao IA"
            self.assertTrue((f2_new_dir / "_formacao_meta.json").is_file())
            self.assertTrue((f1_new_dir / "_formacao_meta.json").is_file())

            # Drop a new sibling file manually and force sync manifests
            (f1_new_dir / "02 - Curso API" / "03 - Setup.rar").write_bytes(b"Rar!setup")
            sync_res = client.post("/api/admin/backup/sync-manifests", json={}, headers=headers)
            self.assertEqual(sync_res.status_code, 200)
            self.assertGreaterEqual(sync_res.get_json()["attachments_paired"], 1)

            # 6. Wipe DB (brand new empty data2) & Idempotent Restore From Zero
            data2 = root / "data2"
            data2.mkdir()
            _app2, client2, headers2 = self._boot_client(data2)

            preview = client2.post(
                "/api/admin/backup/scan-restore",
                json={"folder": str(acervo), "scope": "auto"},
                headers=headers2,
            )
            self.assertEqual(preview.status_code, 200)
            prev_json = preview.get_json()
            self.assertEqual(prev_json["detected_scope"], "acervo")
            self.assertEqual(prev_json["summary"]["formations"], 2)
            self.assertEqual(prev_json["summary"]["courses"], 3)
            self.assertEqual(prev_json["summary"]["links"], 1)
            self.assertGreaterEqual(prev_json["summary"]["attachments"], 7)

            restored1 = client2.post(
                "/api/admin/backup/restore",
                json={"folder": str(acervo), "scope": "auto"},
                headers=headers2,
            )
            self.assertEqual(restored1.status_code, 201)

            cat2 = client2.get("/api/admin/catalog", headers=headers2).get_json()
            self.assertEqual(
                [f["title"] for f in cat2["formations"] if f["title"] != "Minha biblioteca"],
                ["Formacao Design", "Formacao IA"],
            )
            rc1_id = next(c["id"] for c in cat2["courses"] if c["title"] == "Curso API")
            rc1_detail = client2.get(f"/api/admin/courses/{rc1_id}", headers=headers2).get_json()
            self.assertEqual(
                [l["title"] for l in rc1_detail["lessons"]],
                ["Deploy", "Introdução Completa", "Setup"],
            )
            r_intro = rc1_detail["lessons"][1]
            self.assertEqual(r_intro["resource_links"][0]["description"], "Ref oficial")
            self.assertEqual(len(r_intro["resources"]), 5)
            st_intro = client2.get(f"/api/student/lessons/{r_intro['id']}").get_json()
            self.assertTrue(st_intro["study"]["done"])
            self.assertAlmostEqual(st_intro["study"]["position"], 42.5)
            self.assertEqual(st_intro["study"]["note"], "Anotação importante")

            # Run restore a 2nd time -> 0 duplicates!
            restored2 = client2.post(
                "/api/admin/backup/restore",
                json={"folder": str(acervo), "scope": "auto"},
                headers=headers2,
            )
            self.assertEqual(restored2.status_code, 201)
            with closing(sqlite3.connect(data2 / "biblioteca.sqlite")) as db2:
                self.assertEqual(db2.execute("SELECT COUNT(*) FROM courses").fetchone()[0], 3)
                self.assertEqual(db2.execute("SELECT COUNT(*) FROM lessons").fetchone()[0], 6)
                self.assertEqual(db2.execute("SELECT COUNT(*) FROM resources").fetchone()[0], 7)

            # 7. Inner topic physical reorder + Guided Trail manifest round-trip
            topic_course = root / "Curso Topicos"
            (topic_course / "01 - Fundamentos").mkdir(parents=True)
            (topic_course / "01 - Fundamentos" / "01 - Base.mp4").write_bytes(video_bytes)
            (topic_course / "02 - Pratica").mkdir(parents=True)
            (topic_course / "02 - Pratica" / "01 - Exercicio.mp4").write_bytes(video_bytes)

            f_gt_id = next(f["id"] for f in cat2["formations"] if f["title"] == "Formacao IA")
            f_gt_trail = next(
                t["id"]
                for t in cat2["trails"]
                if t["formation"] == f_gt_id and t.get("kind", "catalog") == "catalog"
            )
            tc_imp = client2.post(
                "/api/admin/courses/import-folder",
                json={
                    "folder": str(topic_course),
                    "scope": "course",
                    "trail_id": f_gt_trail,
                    "nested_mode": "internal",
                    "session_title": "Aulas",
                },
                headers=headers2,
            )
            self.assertEqual(tc_imp.status_code, 201)
            tc_id = tc_imp.get_json()["course_id"]
            tc_detail = client2.get(f"/api/admin/courses/{tc_id}", headers=headers2).get_json()
            tc_mod_id = tc_detail["modules"][0]["id"]
            self.assertEqual(tc_detail["modules"][0]["topics"], ["Fundamentos", "Pratica"])

            # Reorder inner topics -> folders rename on disk!
            t_reord = client2.post(
                f"/api/admin/modules/{tc_mod_id}/topics",
                json={"action": "reorder", "topics": ["Pratica", "Fundamentos"]},
                headers=headers2,
            )
            self.assertEqual(t_reord.status_code, 200)
            self.assertTrue((topic_course / "01 - Pratica" / "01 - Exercicio.mp4").is_file())
            self.assertTrue((topic_course / "02 - Fundamentos" / "01 - Base.mp4").is_file())

            # Guided trail linked to Formacao IA -> saved in _formacao_meta.json -> restored on empty DB!
            gt_create = client2.post(
                "/api/admin/trails",
                json={
                    "title": "Trilha SaaS IA",
                    "kind": "trilha",
                    "lock_progression": True,
                    "formation_ids": [f_gt_id],
                },
                headers=headers2,
            )
            self.assertEqual(gt_create.status_code, 201)
            gt_tid = gt_create.get_json()["id"]
            sec_r = client2.post(
                "/api/admin/trail-sections",
                json={"trail_id": gt_tid, "title": "Fase 1"},
                headers=headers2,
            )
            self.assertEqual(sec_r.status_code, 201)
            self.assertEqual(
                client2.post(
                    f"/api/admin/trails/{gt_tid}/courses",
                    json={"action": "add", "course_id": rc1_id, "section_id": sec_r.get_json()["id"]},
                    headers=headers2,
                ).status_code,
                201,
            )
            # Create + rename custom portal category -> synced in _formacao_meta.json -> auto-created on fresh restore!
            cc_res = client2.post(
                "/api/admin/categories",
                json={"label": "Bootcamps"},
                headers=headers2,
            )
            self.assertEqual(cc_res.status_code, 201)
            cc_id = cc_res.get_json()["id"]
            cc_slug = cc_res.get_json()["slug"]
            self.assertEqual(
                client2.patch(
                    f"/api/admin/categories/{cc_id}",
                    json={"label": "Bootcamps Pro"},
                    headers=headers2,
                ).status_code,
                200,
            )
            self.assertEqual(
                client2.patch(
                    f"/api/admin/formations/{f_gt_id}",
                    data={"category": cc_slug},
                    headers=headers2,
                ).status_code,
                200,
            )

            # Sync formation manifest and restore into data3
            self.assertEqual(
                client2.post("/api/admin/backup/sync-manifests", json={}, headers=headers2).status_code,
                200,
            )
            f1_meta = json.loads((f1_new_dir / "_formacao_meta.json").read_text(encoding="utf-8"))
            self.assertEqual(f1_meta["categoria"], cc_slug)
            self.assertEqual(f1_meta["categoria_label"], "Bootcamps Pro")

            data3 = root / "data3"
            data3.mkdir()
            _app3, client3, headers3 = self._boot_client(data3)
            r3 = client3.post(
                "/api/admin/backup/restore",
                json={"folder": str(f1_new_dir), "scope": "auto"},
                headers=headers3,
            )
            self.assertEqual(r3.status_code, 201)
            cat3 = client3.get("/api/admin/catalog", headers=headers3).get_json()
            restored_cat = next((c for c in cat3["categories"] if c["slug"] == cc_slug), None)
            self.assertIsNotNone(restored_cat)
            self.assertEqual(restored_cat["label"], "Bootcamps Pro")
            self.assertFalse(restored_cat["is_system"])
            restored_form = next(f for f in cat3["formations"] if f["title"] == "Formacao IA")
            self.assertEqual(restored_form["category"], cc_slug)
            restored_gt = next(t for t in cat3["trails"] if t["title"] == "Trilha SaaS IA")
            self.assertEqual(restored_gt["kind"], "trilha")
            self.assertTrue(restored_gt["lock_progression"])
            self.assertTrue(any(s["title"] == "Fase 1" and s["trail_id"] == restored_gt["id"] for s in cat3["trail_sections"]))
            self.assertTrue(any(tc["trail_id"] == restored_gt["id"] for tc in cat3["trail_courses"]))

            # 8. Windows long path helper sanity check
            if os.name == "nt":
                self.assertTrue(fs_sync.win_long_path(r"C:\test\a.mp4").startswith("\\\\?\\"))
                self.assertTrue(fs_sync.win_long_path(r"\\server\share\a.mp4").startswith("\\\\?\\UNC\\"))

    def test_reversible_reactions_and_inherited_enrollments(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            data = root / "data"
            data.mkdir()
            _app, client, headers = self._boot_client(data)

            # Create custom category, 2 formations, trails, courses, lessons
            cat_res = client.post("/api/admin/categories", json={"label": "Vibe Coding"}, headers=headers)
            self.assertEqual(cat_res.status_code, 201)
            cat_slug = cat_res.get_json()["slug"]

            f1 = client.post(
                "/api/admin/formations",
                json={"title": "Formacao Vibe", "category": cat_slug},
                headers=headers,
            ).get_json()["id"]
            f2 = client.post(
                "/api/admin/formations",
                json={"title": "Formacao Extra", "category": "formacao"},
                headers=headers,
            ).get_json()["id"]
            t1 = client.post(
                "/api/admin/trails",
                json={"formation_id": f1, "title": "Base"},
                headers=headers,
            ).get_json()["id"]
            t2 = client.post(
                "/api/admin/trails",
                json={"formation_id": f2, "title": "Modulo Extra"},
                headers=headers,
            ).get_json()["id"]
            c1 = client.post(
                "/api/admin/courses",
                json={"title": "Curso 1", "trail_id": t1},
                headers=headers,
            ).get_json()["id"]
            l1 = client.post(
                f"/api/admin/courses/{c1}/lessons",
                data={"title": "Aula Teste"},
                headers=headers,
            ).get_json()["id"]

            # Create student account
            st_id = client.post(
                "/api/admin/users",
                json={"name": "AlunoTeste", "password": "fixture-password-1"},
                headers=headers,
            ).get_json()["id"]
            st_client = _app.test_client()
            st_sess = st_client.get("/api/auth/session").get_json()
            st_login = st_client.post(
                "/api/auth/login",
                json={"name": "AlunoTeste", "password": "fixture-password-1"},
                headers={"X-CSRF-Token": st_sess["csrf"]},
            )
            self.assertEqual(st_login.status_code, 200)
            st_headers = {"X-CSRF-Token": st_login.get_json()["csrf"]}

            # Initially no access
            self.assertEqual(st_client.get(f"/api/student/lessons/{l1}").status_code, 404)

            # Enroll student in Formation f2 -> access to future course added to f2
            self.assertEqual(
                client.post(
                    "/api/admin/enrollments",
                    json={"user_id": st_id, "formation_id": f2, "enrolled": True},
                    headers=headers,
                ).status_code,
                200,
            )
            c2 = client.post(
                "/api/admin/courses",
                json={"title": "Curso Futuro em f2", "trail_id": t2},
                headers=headers,
            ).get_json()["id"]
            l2 = client.post(
                f"/api/admin/courses/{c2}/lessons",
                data={"title": "Aula Futura"},
                headers=headers,
            ).get_json()["id"]
            self.assertEqual(st_client.get(f"/api/student/lessons/{l2}").status_code, 200)
            self.assertEqual(st_client.get(f"/api/student/lessons/{l1}").status_code, 404)

            # Enroll student in Category `cat_slug` -> automatically unlocks f1 & c1 & any new course in f1
            self.assertEqual(
                client.post(
                    "/api/admin/enrollments",
                    json={"user_id": st_id, "category": cat_slug, "enrolled": True},
                    headers=headers,
                ).status_code,
                200,
            )
            self.assertEqual(st_client.get(f"/api/student/lessons/{l1}").status_code, 200)
            c1_new = client.post(
                "/api/admin/courses",
                json={"title": "Novo Curso na Categoria", "trail_id": t1},
                headers=headers,
            ).get_json()["id"]
            l1_new = client.post(
                f"/api/admin/courses/{c1_new}/lessons",
                data={"title": "Nova Aula"},
                headers=headers,
            ).get_json()["id"]
            l1_new_resp = st_client.get(f"/api/student/lessons/{l1_new}")
            self.assertEqual(l1_new_resp.status_code, 200)
            self.assertEqual(l1_new_resp.get_json()["trail"]["kind"], "catalog")
            c1_new_resp = st_client.get(f"/api/student/courses/{c1_new}")
            self.assertEqual(c1_new_resp.status_code, 200)
            self.assertEqual(c1_new_resp.get_json()["trail"]["kind"], "catalog")

            # Verify admin users endpoint returns enrolled_formations & enrolled_categories
            users_list = client.get("/api/admin/users", headers=headers).get_json()["users"]
            st_row = next(u for u in users_list if u["id"] == st_id)
            self.assertIn(f2, st_row["enrolled_formations"])
            self.assertIn(cat_slug, st_row["enrolled_categories"])

            # Reversible Like / Dislike toggle & Done / Undone
            r1 = st_client.post(
                f"/api/student/lessons/{l1}/study",
                json={"action": "like"},
                headers=st_headers,
            ).get_json()
            self.assertEqual(r1["reaction"], 1)
            r2 = st_client.post(
                f"/api/student/lessons/{l1}/study",
                json={"action": "like"},
                headers=st_headers,
            ).get_json()
            self.assertEqual(r2["reaction"], 0)
            r3 = st_client.post(
                f"/api/student/lessons/{l1}/study",
                json={"action": "dislike"},
                headers=st_headers,
            ).get_json()
            self.assertEqual(r3["reaction"], -1)
            r4 = st_client.post(
                f"/api/student/lessons/{l1}/study",
                json={"action": "like"},
                headers=st_headers,
            ).get_json()
            self.assertEqual(r4["reaction"], 1)
            r5 = st_client.post(
                f"/api/student/lessons/{l1}/study",
                json={"action": "dislike"},
                headers=st_headers,
            ).get_json()
            self.assertEqual(r5["reaction"], -1)
            r6 = st_client.post(
                f"/api/student/lessons/{l1}/study",
                json={"action": "dislike"},
                headers=st_headers,
            ).get_json()
            self.assertEqual(r6["reaction"], 0)

            d1 = st_client.post(
                f"/api/student/lessons/{l1}/study",
                json={"action": "done"},
                headers=st_headers,
            ).get_json()
            self.assertTrue(d1["done"])
            self.assertEqual(d1["stats"]["xp"], 20)
            d2 = st_client.post(
                f"/api/student/lessons/{l1}/study",
                json={"action": "undone"},
                headers=st_headers,
            ).get_json()
            self.assertFalse(d2["done"])
            self.assertEqual(d2["stats"]["xp"], 0)

            # Revoke category -> access removed
            self.assertEqual(
                client.post(
                    "/api/admin/enrollments",
                    json={"user_id": st_id, "category": cat_slug, "enrolled": False},
                    headers=headers,
                ).status_code,
                200,
            )
            self.assertEqual(st_client.get(f"/api/student/lessons/{l1}").status_code, 404)

            with closing(sqlite3.connect(data / "biblioteca.sqlite")) as db:
                self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_self_contained_acervo_root_manual_uploads_consolidation_and_restore(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            data = root / "data"
            data.mkdir()
            acervo = root / "MeuAcervoWindows"
            _app, client, headers = self._boot_client(data)

            # 1. Configure custom Acervo root folder
            s0 = client.get("/api/admin/backup/settings", headers=headers)
            self.assertEqual(s0.status_code, 200)
            s1 = client.patch(
                "/api/admin/backup/settings",
                json={"acervo_root": str(acervo)},
                headers=headers,
            )
            self.assertEqual(s1.status_code, 200)
            self.assertEqual(Path(s1.get_json()["acervo_root"]).resolve(), acervo.resolve())
            self.assertTrue(acervo.is_dir())

            # 2. Manual Admin creations (Custom Category -> Formation -> Course -> Lesson w/ video + attachment + transcript + E-book)
            cat_res = client.post("/api/admin/categories", json={"label": "Marketing SaaS"}, headers=headers)
            self.assertEqual(cat_res.status_code, 201)
            cat_slug = cat_res.get_json()["slug"]

            f_res = client.post(
                "/api/admin/formations",
                json={
                    "title": "Especialização em Marketing para SaaS",
                    "category": cat_slug,
                    "description": "Formação manual auto-contida",
                },
                headers=headers,
            )
            self.assertEqual(f_res.status_code, 201)
            f_payload = f_res.get_json()
            fid = f_payload["id"]

            # Find formation + create catalog trail linked to formation
            cat_json = client.get("/api/admin/catalog", headers=headers).get_json()
            f_row = next(f for f in cat_json["formations"] if f["id"] == fid)
            f_dir = Path(f_row["source_folder"])
            self.assertTrue(f_dir.is_dir())
            self.assertEqual(f_dir.parent.resolve(), acervo.resolve())
            self.assertTrue((f_dir / "_formacao_meta.json").is_file())

            t_res = client.post(
                "/api/admin/trails",
                json={"formation_id": fid, "title": "Geral"},
                headers=headers,
            )
            self.assertEqual(t_res.status_code, 201)
            tid = t_res.get_json()["id"]

            c_res = client.post(
                "/api/admin/courses",
                json={"title": "Seja bem vindo", "trail_id": tid, "description": "Curso manual"},
                headers=headers,
            )
            self.assertEqual(c_res.status_code, 201)
            cid = c_res.get_json()["id"]
            cat_after_c = client.get("/api/admin/catalog", headers=headers).get_json()
            c_summary0 = next(c for c in cat_after_c["courses"] if c["id"] == cid)
            c_dir = Path(c_summary0["source_folder"])
            self.assertTrue(c_dir.is_dir())
            self.assertEqual(c_dir.parent.resolve(), f_dir.resolve())
            self.assertTrue((c_dir / "_curso_meta.json").is_file())

            vid_bytes = self._make_sample_video_bytes(root)

            l_res = client.post(
                f"/api/admin/courses/{cid}/lessons",
                data={
                    "title": "Boas Vindas",
                    "topic": "Comece Aqui",
                    "description": "Aula inicial do SaaS.",
                    "resource_links": json.dumps([{"title": "Checklist Notion", "url": "https://example.com/saas"}]),
                    "video": (io.BytesIO(vid_bytes), "intro_manual.mp4"),
                    "assets": (io.BytesIO(b"PDF-FAKE-CONTENT"), "GuiaSaaS.pdf"),
                },
                headers=headers,
            )
            self.assertEqual(l_res.status_code, 201)
            lid = l_res.get_json()["id"]

            # Verify files landed inside clean Explorer folders under acervo_root (NOT dados/arquivos/)
            disk_vids = list(c_dir.rglob("*.mp4"))
            self.assertEqual(len(disk_vids), 1)
            video_path = disk_vids[0]
            self.assertNotIn("arquivos", video_path.parts)
            self.assertTrue(any(p.name.endswith("GuiaSaaS.pdf") for p in video_path.parent.iterdir()))

            # Upload 2 distinct language subtitles (.pt.srt and .en.srt) and verify player tracks + delete one
            pt_srt = b"1\n00:00:00,000 --> 00:00:02,000\nOla em Portugues\n"
            en_srt = b"1\n00:00:00,000 --> 00:00:02,000\nHello in English\n"
            up_sub = client.post(
                f"/api/admin/subtitles/lesson/{lid}/upload",
                data={
                    "files": [
                        (io.BytesIO(pt_srt), f"{video_path.stem}.pt.srt"),
                        (io.BytesIO(en_srt), f"{video_path.stem}.en.srt"),
                    ]
                },
                headers=headers,
            )
            self.assertEqual(up_sub.status_code, 201)
            self.assertEqual(sorted(t["lang"] for t in up_sub.get_json()["tracks"] if t["ext"] in {".srt", ".vtt"}), ["en", "pt"])

            st_lesson = client.get(f"/api/student/lessons/{lid}").get_json()
            sub_tracks = st_lesson["lesson"]["subtitle_tracks"]
            self.assertEqual([t["lang"] for t in sub_tracks], ["pt", "en"])
            vtt_pt = client.get(sub_tracks[0]["url"])
            vtt_en = client.get(sub_tracks[1]["url"])
            self.assertEqual(vtt_pt.status_code, 200)
            self.assertEqual(vtt_en.status_code, 200)
            self.assertIn(b"Ola em Portugues", vtt_pt.data)
            self.assertIn(b"Hello in English", vtt_en.data)

            # Delete English subtitle via Admin panel API -> Portuguese stays intact
            en_track = next(t for t in up_sub.get_json()["tracks"] if t["lang"] == "en")
            del_sub = client.delete(
                f"/api/admin/subtitles/lesson/{lid}/track",
                json={"track_path": en_track["path"], "track_name": en_track["name"]},
                headers=headers,
            )
            self.assertEqual(del_sub.status_code, 200)
            self.assertFalse(Path(en_track["path"]).exists())
            st_lesson_after = client.get(f"/api/student/lessons/{lid}").get_json()
            self.assertEqual([t["lang"] for t in st_lesson_after["lesson"]["subtitle_tracks"]], ["pt"])

            # Re-importing the exact same course folder via /api/admin/courses/import-folder must NOT duplicate!
            reimp = client.post(
                "/api/admin/courses/import-folder",
                json={"folder": str(c_dir), "scope": "course", "trail_id": tid},
                headers=headers,
            )
            self.assertEqual(reimp.status_code, 201)

            # Create an E-book platform resource and ensure it moves into <acervo_root>/_atelier_ebooks/
            eb_res = client.post(
                "/api/admin/platform-resources",
                data={
                    "kind": "ebook",
                    "title": "Playbook SaaS",
                    "description": "Ebook oficial",
                    "file": (io.BytesIO(b"%PDF-1.4\nplaybook"), "PlaybookSaaS.pdf"),
                },
                headers=headers,
            )
            self.assertEqual(eb_res.status_code, 201)
            self.assertTrue((acervo / "_acervo_meta.json").is_file())
            ebooks_dir = acervo / "_atelier_ebooks"
            self.assertTrue(ebooks_dir.is_dir())
            self.assertTrue(any(p.name.endswith("PlaybookSaaS.pdf") for p in ebooks_dir.iterdir()))

            # 3. Simulate BOTH a legacy/loose course AND legacy duplicate DB rows before consolidation
            arquivos_dir = data / "arquivos"
            arquivos_dir.mkdir(parents=True, exist_ok=True)
            loose_vid = arquivos_dir / "deadbeef-aula_solta.mp4"
            loose_vid.write_bytes(vid_bytes)
            import app_state
            with _app.app_context(), app_state.db() as conn:
                # Legacy loose course in dados/arquivos/
                conn.execute(
                    "INSERT INTO courses (trail_id, trail, title, source_folder, position, uid) VALUES (?, 'Geral', ?, '', 9, ?)",
                    (tid, "Curso Solto Antigo", uuid4().hex),
                )
                loose_cid = conn.execute("SELECT last_insert_rowid()").fetchone()[0]
                conn.execute(
                    "INSERT INTO modules (course, title, position, uid) VALUES (?, 'Principal', 1, ?)",
                    (loose_cid, uuid4().hex),
                )
                loose_mid = conn.execute("SELECT last_insert_rowid()").fetchone()[0]
                conn.execute(
                    "INSERT INTO lessons (course, section, module_id, title, video, aula_uid, position) VALUES (?, 'Principal', ?, 'Aula Perdida', ?, 'uid-loose-1', 1)",
                    (loose_cid, loose_mid, str(loose_vid)),
                )
                # Inject a duplicate lesson pointing to the same video inside cid to verify deduplication!
                c1_mod_id = conn.execute("SELECT module_id FROM lessons WHERE id=?", (lid,)).fetchone()[0]
                conn.execute(
                    "INSERT INTO lessons (course, section, module_id, title, video, aula_uid, position) VALUES (?, 'Aulas', ?, 'Boas Vindas Dup', ?, ?, 9)",
                    (cid, c1_mod_id, str(video_path), uuid4().hex),
                )
                conn.commit()

            # Check backup settings detects loose video
            s2 = client.get("/api/admin/backup/settings", headers=headers).get_json()
            self.assertGreaterEqual(s2["loose_videos"], 1)

            # 4. Run Consolidate & Sync -> deduplicates AND moves loose file into Explorer folder under acervo_root
            sync_res = client.post("/api/admin/backup/sync-manifests", headers=headers)
            self.assertEqual(sync_res.status_code, 200)
            sync_json = sync_res.get_json()
            self.assertGreaterEqual(sync_json["files_consolidated"], 1)
            self.assertGreaterEqual(sync_json["duplicates_merged"], 1)
            self.assertFalse(loose_vid.exists())
            s3 = client.get("/api/admin/backup/settings", headers=headers).get_json()
            self.assertEqual(s3["loose_videos"], 0)
            self.assertEqual(s3["loose_ebooks"], 0)

            c_detail_dedup = client.get(f"/api/admin/courses/{cid}", headers=headers).get_json()
            self.assertEqual(len(c_detail_dedup["lessons"]), 1)

            cat_loose = client.get("/api/admin/catalog", headers=headers).get_json()
            loose_summary = next(c for c in cat_loose["courses"] if c["id"] == loose_cid)
            loose_sf = Path(loose_summary["source_folder"])
            self.assertTrue(loose_sf.is_dir())
            self.assertTrue(str(loose_sf.resolve()).startswith(str(acervo.resolve())))
            self.assertTrue(any(loose_sf.rglob("*.mp4")))

            # 5. Copy the entire Acervo folder to a brand-new drive/path and restore on an empty DB!
            copied_acervo = root / "DriveExternoCopia" / "MeuAcervoBackup"
            shutil.copytree(acervo, copied_acervo)

            data_clean = root / "data_clean"
            data_clean.mkdir()
            _app2, client2, headers2 = self._boot_client(data_clean)
            scan2 = client2.post(
                "/api/admin/backup/scan-restore",
                json={"folder": str(copied_acervo), "scope": "auto"},
                headers=headers2,
            )
            self.assertEqual(scan2.status_code, 200)
            self.assertEqual(scan2.get_json()["detected_scope"], "acervo")

            rest2 = client2.post(
                "/api/admin/backup/restore",
                json={"folder": str(copied_acervo), "scope": "auto"},
                headers=headers2,
            )
            self.assertEqual(rest2.status_code, 201)

            cat2 = client2.get("/api/admin/catalog", headers=headers2).get_json()
            self.assertTrue(any(c["slug"] == cat_slug and c["label"] == "Marketing SaaS" for c in cat2["categories"]))
            self.assertTrue(any(f["title"] == "Especialização em Marketing para SaaS" for f in cat2["formations"]))
            self.assertFalse(any(f["title"] == "Minha biblioteca" for f in cat2["formations"]))
            self.assertTrue(any(c["title"] == "Seja bem vindo" for c in cat2["courses"]))
            self.assertTrue(any(c["title"] == "Curso Solto Antigo" for c in cat2["courses"]))

            ebooks2 = client2.get("/api/admin/platform-resources", headers=headers2).get_json()["items"]
            self.assertTrue(any(it["title"] == "Playbook SaaS" and it["kind"] == "ebook" and it["file_exists"] for it in ebooks2))

            # Also verify restoring ONLY the copied Formation folder onto another fresh blank DB!
            copied_formation_dir = copied_acervo / f_dir.name
            data_clean_f = root / "data_clean_formation"
            data_clean_f.mkdir()
            _app3, client3, headers3 = self._boot_client(data_clean_f)
            rest_f = client3.post(
                "/api/admin/backup/restore",
                json={"folder": str(copied_formation_dir), "scope": "auto"},
                headers=headers3,
            )
            self.assertEqual(rest_f.status_code, 201)
            cat3 = client3.get("/api/admin/catalog", headers=headers3).get_json()
            self.assertTrue(any(c["slug"] == cat_slug and c["label"] == "Marketing SaaS" for c in cat3["categories"]))
            self.assertTrue(any(f["title"] == "Especialização em Marketing para SaaS" for f in cat3["formations"]))
            self.assertTrue(any(c["title"] == "Seja bem vindo" for c in cat3["courses"]))

    def test_zero_dados_duplication_and_live_acervo_sync(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            data = root / "data"
            data.mkdir()
            acervo = root / "AcervoPrincipal"
            _app, client, headers = self._boot_client(data)
            self.assertEqual(
                client.patch("/api/admin/backup/settings", json={"acervo_root": str(acervo), "live_sync_enabled": True}, headers=headers).status_code,
                200,
            )

            cov_buf = io.BytesIO()
            Image.new("RGB", (120, 68), "purple").save(cov_buf, "PNG")
            cov_bytes = cov_buf.getvalue()
            vid_bytes = self._make_sample_video_bytes(root)

            f_res = client.post(
                "/api/admin/formations",
                data={"title": "Formacao Sem Duplicidade", "formation_cover": (io.BytesIO(cov_bytes), "fcov.png")},
                headers=headers,
            )
            self.assertEqual(f_res.status_code, 201)
            fid = f_res.get_json()["id"]
            tid = client.post("/api/admin/trails", json={"formation_id": fid, "title": "Geral"}, headers=headers).get_json()["id"]

            c_res = client.post(
                "/api/admin/courses",
                data={
                    "title": "Curso Principal",
                    "trail_id": str(tid),
                    "cover": (io.BytesIO(cov_bytes), "ccov.png"),
                    "copilot_video": (io.BytesIO(vid_bytes), "cop.mp4"),
                },
                headers=headers,
            )
            self.assertEqual(c_res.status_code, 201)
            cid = c_res.get_json()["id"]
            self.assertEqual(
                client.post(
                    f"/api/admin/courses/{cid}/lessons",
                    data={"title": "Aula Base", "video": (io.BytesIO(vid_bytes), "base.mp4")},
                    headers=headers,
                ).status_code,
                201,
            )

            # ZERO files left behind in dados/arquivos! Everything lives directly in Acervo!
            arquivos_dir = data / "arquivos"
            leftover = [p for p in arquivos_dir.iterdir() if p.is_file()] if arquivos_dir.is_dir() else []
            self.assertEqual(leftover, [])

            # Drop an unreferenced legacy orphan into dados/arquivos + drop a new lesson video directly into Explorer folder
            arquivos_dir.mkdir(parents=True, exist_ok=True)
            orphan_file = arquivos_dir / "old_orphan_cover.webp"
            orphan_file.write_bytes(cov_bytes)

            cat_j = client.get("/api/admin/catalog", headers=headers).get_json()
            c_dir = Path(next(c for c in cat_j["courses"] if c["id"] == cid)["source_folder"])
            (c_dir / "02 - Adicionada No Explorer.mp4").write_bytes(vid_bytes)
            (c_dir / "02 - Adicionada No Explorer.pt.srt").write_text(
                "1\n00:00:00,000 --> 00:00:01,500\nSincronizada ao vivo\n",
                encoding="utf-8",
            )

            # Live Sync Now reconciles Explorer additions & purges dados/arquivos orphan cleanly
            ls_res = client.post("/api/admin/backup/live-sync-now", headers=headers)
            self.assertEqual(ls_res.status_code, 200)
            ls_json = ls_res.get_json()
            self.assertGreaterEqual(ls_json["orphans_purged"], 1)
            self.assertFalse(orphan_file.exists())

            c_det1 = client.get(f"/api/admin/courses/{cid}", headers=headers).get_json()
            self.assertEqual([l["title"] for l in c_det1["lessons"]], ["Aula Base", "Adicionada No Explorer"])

            # Delete file directly in Explorer -> live sync prunes the deleted lesson cleanly
            (c_dir / "02 - Adicionada No Explorer.mp4").unlink()
            (c_dir / "02 - Adicionada No Explorer.pt.srt").unlink()
            ls_res2 = client.post("/api/admin/backup/live-sync-now", headers=headers)
            self.assertEqual(ls_res2.status_code, 200)
            self.assertGreaterEqual(ls_res2.get_json()["lessons_pruned"], 1)
            c_det2 = client.get(f"/api/admin/courses/{cid}", headers=headers).get_json()
            self.assertEqual([l["title"] for l in c_det2["lessons"]], ["Aula Base"])

            # Verify live_sync_enabled & show_student_transcript toggles
            tog = client.patch("/api/admin/backup/settings", json={"live_sync_enabled": False}, headers=headers).get_json()
            self.assertFalse(tog["live_sync_enabled"])
            tog2 = client.patch("/api/admin/backup/settings", json={"live_sync_enabled": True}, headers=headers).get_json()
            self.assertTrue(tog2["live_sync_enabled"])

            prefs0 = client.get("/api/auth/session").get_json()["preferences"]
            self.assertFalse(prefs0["show_student_transcript"])
            self.assertEqual(
                client.patch("/api/admin/settings", json={"show_student_transcript": True}, headers=headers).status_code,
                200,
            )
            prefs1 = client.get("/api/auth/session").get_json()["preferences"]
            self.assertTrue(prefs1["show_student_transcript"])

            # Delete course via Admin -> quarantined into <acervo>/_Lixeira so live-sync never resurrects it!
            self.assertEqual(client.delete(f"/api/admin/courses/{cid}", headers=headers).status_code, 200)
            self.assertFalse(c_dir.exists())
            self.assertTrue((acervo / "_Lixeira").is_dir())
            ls_res3 = client.post("/api/admin/backup/live-sync-now", headers=headers)
            self.assertEqual(ls_res3.status_code, 200)
            cat_after_del = client.get("/api/admin/catalog", headers=headers).get_json()
            self.assertFalse(any(c["title"] == "Curso Principal" for c in cat_after_del["courses"]))


class SubtitleStudioFlow(unittest.TestCase):
    def _sample_video_bytes(self, root: Path) -> bytes:
        frame = Image.new("RGB", (64, 36), "navy")
        sample = root / "_sample_sub_src.mp4"
        with av.open(str(sample), "w") as output:
            stream = output.add_stream("mpeg4", rate=24)
            stream.width, stream.height, stream.pix_fmt = 64, 36, "yuv420p"
            output.mux(stream.encode(av.VideoFrame.from_image(frame)))
            output.mux(stream.encode(None))
        return sample.read_bytes()

    def _boot_client(self, data: Path):
        import app_state
        import catalog
        import services
        import uploads
        import api as api_mod
        from app import app

        media = data / "arquivos"
        media.mkdir(parents=True, exist_ok=True)
        os.environ["ATELIER_DATA"] = str(data)
        os.environ["ATELIER_DISABLE_DEBOUNCE"] = "1"
        for mod in (app_state, services, uploads, api_mod):
            if hasattr(mod, "DATA"):
                mod.DATA = data
            if hasattr(mod, "MEDIA"):
                mod.MEDIA = media
        with app.app_context():
            app_state.db().executescript(app_state.SCHEMA)
            catalog.migrate(app_state.db())
        app.testing = True
        client = app.test_client()
        sess = client.get("/api/auth/session").get_json()
        headers = {"X-CSRF-Token": sess["csrf"]}
        login_res = client.post(
            "/api/auth/login",
            json={"name": "Root", "password": "fixture-123"},
            headers=headers,
        )
        self.assertEqual(login_res.status_code, 200)
        return app, client, {"X-CSRF-Token": login_res.get_json()["csrf"]}

    def test_srt_translators_preserve_timings_and_argos_packages(self):
        from types import SimpleNamespace
        from unittest.mock import patch
        import subtitle_translator as st

        sample_srt = (
            "1\n"
            "00:00:01,250 --> 00:00:04,500\n"
            "Hello world!\n\n"
            "2\n"
            "00:00:05,000 --> 00:00:08,125\n"
            "Welcome to Atelier\nLine two.\n"
        )
        blocks = st.parse_srt_blocks(sample_srt)
        self.assertEqual(len(blocks), 2)
        self.assertEqual(blocks[0]["timing"], "00:00:01,250 --> 00:00:04,500")
        self.assertEqual(blocks[1]["timing"], "00:00:05,000 --> 00:00:08,125")

        # 1) Google Free (deep-translator)
        class FakeGoogleTranslator:
            def __init__(self, source="auto", target="pt"):
                self.source = source
                self.target = target

            def translate(self, text: str) -> str:
                return text.replace("Hello world!", "Olá mundo!").replace("Welcome to Atelier", "Bem-vindo ao Atelier")

        with patch("deep_translator.GoogleTranslator", FakeGoogleTranslator):
            out_free, count = st.translate_srt_content(
                sample_srt, source_lang="en", target_lang="pt", provider="google_free"
            )
        self.assertEqual(count, 2)
        parsed_free = st.parse_srt_blocks(out_free)
        self.assertEqual([b["index"] for b in parsed_free], ["1", "2"])
        self.assertEqual([b["timing"] for b in parsed_free], [b["timing"] for b in blocks])
        self.assertIn("Olá mundo!", parsed_free[0]["text"])

        # 2) Google Cloud API (Official)
        class FakeResp:
            def __init__(self, payload: dict):
                self._payload = json.dumps(payload).encode("utf-8")

            def read(self):
                return self._payload

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        def fake_urlopen(req, timeout=30):
            body = json.loads(req.data.decode("utf-8"))
            return FakeResp({"data": {"translations": [{"translatedText": f"[GO]{q}"} for q in body["q"]]}})

        with patch.object(st, "urlopen", side_effect=fake_urlopen):
            out_go, _ = st.translate_srt_content(
                sample_srt,
                source_lang="en",
                target_lang="pt",
                provider="google_official",
                google_api_key="fake-api-key",
            )
        parsed_go = st.parse_srt_blocks(out_go)
        self.assertEqual([b["timing"] for b in parsed_go], [b["timing"] for b in blocks])
        self.assertTrue(parsed_go[0]["text"].startswith("[GO]"))

        # 3) Argos Translate (100% offline) + package discovery/install
        class FakeArgosTranslation:
            def translate(self, txt: str) -> str:
                return f"[ARGOS]{txt}"

        fake_en = SimpleNamespace(code="en", name="English", get_translation=lambda to: FakeArgosTranslation() if to.code == "pt" else None)
        fake_pt = SimpleNamespace(code="pt", name="Portuguese", get_translation=lambda to: None)
        installed_pkgs = [SimpleNamespace(from_code="en", to_code="es", from_name="English", to_name="Spanish")]
        downloaded_flags = {"installed": False}

        class FakePkg:
            from_code = "en"
            to_code = "pt"
            from_name = "English"
            to_name = "Portuguese"

            def download(self):
                return "fake.argosmodel"

        fake_pkg_mod = SimpleNamespace(
            update_package_index=lambda: None,
            get_installed_packages=lambda: list(installed_pkgs),
            get_available_packages=lambda: [FakePkg()],
            install_from_path=lambda p: installed_pkgs.append(FakePkg()) or downloaded_flags.update(installed=True),
        )
        fake_tr_mod = SimpleNamespace(get_installed_languages=lambda: [fake_en, fake_pt])
        fake_argos = SimpleNamespace(package=fake_pkg_mod, translate=fake_tr_mod)

        # Ensure C-extension numpy isn't unloaded when patch.dict(sys.modules) exits
        try:
            import numpy  # noqa: F401
        except ImportError:
            pass

        with patch.dict(sys.modules, {"argostranslate": fake_argos, "argostranslate.package": fake_pkg_mod, "argostranslate.translate": fake_tr_mod}):
            avail = st.list_argos_available_packages(refresh=True)
            self.assertEqual(len(avail), 1)
            self.assertFalse(avail[0]["installed"])
            pkg_res = st.install_argos_package("en", "pt")
            self.assertTrue(pkg_res["installed"])
            self.assertTrue(downloaded_flags["installed"])

            out_argos, _ = st.translate_srt_content(
                sample_srt, source_lang="en", target_lang="pt", provider="argos_offline"
            )
        parsed_argos = st.parse_srt_blocks(out_argos)
        self.assertEqual([b["timing"] for b in parsed_argos], [b["timing"] for b in blocks])
        self.assertTrue(parsed_argos[1]["text"].startswith("[ARGOS]"))

        # 4) Auto-detection PT-BR -> EN regression: must NEVER turn 'auto' into 'en' and copy PT text unchanged!
        pt_srt = (
            "1\n00:00:00,000 --> 00:00:02,000\nOlá, bem-vindo à nossa aula sobre agentes!\n\n"
            "2\n00:00:02,500 --> 00:00:05,000\nHoje vamos configurar a automação com segurança.\n"
        )
        self.assertEqual(st.detect_text_language(pt_srt), "pt")

        # Missing pt->en package must raise explicit error instead of emitting fake PT-BR .en.srt
        with patch.dict(sys.modules, {"argostranslate": fake_argos, "argostranslate.package": fake_pkg_mod, "argostranslate.translate": fake_tr_mod}):
            with self.assertRaises(ValueError):
                st.translate_srt_content(pt_srt, source_lang="auto", target_lang="en", provider="argos_offline")

        # Available pt->en Argos translation translates properly even with source_lang='auto'
        fake_pt_to_en = SimpleNamespace(
            code="pt",
            name="Portuguese",
            get_translation=lambda to: (SimpleNamespace(translate=lambda t: "Hello, welcome to our lesson!") if to.code == "en" else None),
        )
        fake_tr_pt_en = SimpleNamespace(get_installed_languages=lambda: [fake_pt_to_en, fake_en])
        fake_argos2 = SimpleNamespace(package=fake_pkg_mod, translate=fake_tr_pt_en)
        with patch.dict(sys.modules, {"argostranslate": fake_argos2, "argostranslate.package": fake_pkg_mod, "argostranslate.translate": fake_tr_pt_en}):
            out_pt_en, _ = st.translate_srt_content(pt_srt, source_lang="auto", target_lang="en", provider="argos_offline")
        self.assertIn("Hello, welcome", out_pt_en)

        # Untranslated echo guard: if provider echoes PT-BR unchanged when target='en', fail loudly
        class EchoGT:
            def __init__(self, source="auto", target="en"):
                pass

            def translate(self, txt: str) -> str:
                return txt

        with (
            patch.object(st, "_google_translate_array_endpoint", lambda texts, src, tgt, **kw: list(texts)),
            patch.object(st, "_google_translate_single_endpoint", lambda txt, src, tgt, **kw: txt),
            patch("deep_translator.GoogleTranslator", EchoGT),
        ):
            with self.assertRaises(RuntimeError):
                st.translate_srt_content(pt_srt, source_lang="auto", target_lang="en", provider="google_free")

    def test_openrouter_cover_catalog_and_llm_prompt_pipeline(self):
        from unittest.mock import patch
        import cover_generator as cg

        with tempfile.TemporaryDirectory() as temporary:
            data = Path(temporary) / "data"
            data.mkdir(parents=True, exist_ok=True)
            _, client, headers = self._boot_client(data)

            patch_res = client.patch(
                "/api/admin/settings",
                json={
                    "image_provider": "openrouter",
                    "image_model": "google/gemini-2.5-flash-image",
                    "image_style": "auto",
                    "image_llm_model": "deepseek/deepseek-chat",
                    "image_use_llm_prompt": True,
                    "openrouter_api_key": "sk-or-test-key-9999",
                },
                headers=headers,
            )
            self.assertEqual(patch_res.status_code, 200)
            st = patch_res.get_json()["image_settings"]
            self.assertEqual(st["image_provider"], "openrouter")
            self.assertEqual(st["image_style"], "auto")
            self.assertTrue(st["openrouter_api_key_set"])
            self.assertEqual(st["openrouter_api_key_hint"], "•••9999")
            self.assertNotIn("openrouter_api_key", st)

            f_res = client.post("/api/admin/formations", json={"title": "Arte Digital"}, headers=headers)
            fid = f_res.get_json()["id"]
            t_res = client.post("/api/admin/trails", json={"formation": fid, "title": "Base"}, headers=headers)
            tid = t_res.get_json()["id"]
            c_res = client.post("/api/admin/courses", json={"trail_id": tid, "title": "Perspectiva Dinâmica"}, headers=headers)
            cid = c_res.get_json()["id"]
            m_res = client.post("/api/admin/modules", json={"course": cid, "title": "Módulo 1"}, headers=headers)
            mid = m_res.get_json()["id"]
            l_res = client.post(
                f"/api/admin/courses/{cid}/lessons",
                json={
                    "module_id": mid,
                    "title": "Enfoque e Distorção",
                },
                headers=headers,
            )
            self.assertEqual(l_res.status_code, 201)
            lid = l_res.get_json()["id"]
            from app import app as _flask_app
            import app_state as _as
            with _flask_app.app_context():
                _as.db().execute(
                    "UPDATE lessons SET transcript=? WHERE id=?",
                    (
                        "1\n00:00:00,000 --> 00:00:05,000\nHoje vamos aprender perspectiva de três pontos e anatomia dinâmica em movimento.",
                        lid,
                    ),
                )
                _as.db().commit()

            fake_img_resp = {
                "data": [
                    {
                        "id": "google/gemini-2.5-flash-image",
                        "name": "Nano Banana",
                        "architecture": {"output_modalities": ["image", "text"], "input_modalities": ["text", "image"]},
                        "supported_parameters": {"aspect_ratio": {"values": ["16:9", "9:16"]}},
                        "created": 100,
                    },
                    {
                        "id": "black-forest-labs/flux-3-image-klein",
                        "name": "FLUX 3 Image Klein",
                        "architecture": {"output_modalities": ["image"], "input_modalities": ["text"]},
                        "created": 90,
                    },
                ]
            }
            fake_llm_resp = {
                "data": [
                    {
                        "id": "deepseek/deepseek-chat",
                        "name": "DeepSeek Chat",
                        "architecture": {"output_modalities": ["text"]},
                        "pricing": {"prompt": "0.0000002", "completion": "0.0000006"},
                        "context_length": 64000,
                        "created": 100,
                    },
                    {
                        "id": "meta-llama/llama-3:free",
                        "name": "Llama 3 Free",
                        "architecture": {"output_modalities": ["text"]},
                        "pricing": {"prompt": "0", "completion": "0"},
                        "context_length": 8192,
                        "created": 90,
                    },
                ]
            }
            with patch.object(cg, "_http_get_json", side_effect=[fake_img_resp, fake_llm_resp]):
                cat_res = client.get("/api/admin/covers/openrouter/models?kind=all&refresh=1", headers=headers)
            self.assertEqual(cat_res.status_code, 200)
            cat_body = cat_res.get_json()
            self.assertEqual(len(cat_body["image_models"]), 2)
            self.assertEqual(cat_body["image_models"][0]["endpoint_mode"], "chat")
            self.assertEqual(cat_body["image_models"][1]["endpoint_mode"], "images")
            self.assertTrue(any(m["is_free"] for m in cat_body["llm_models"]))

            seen_payloads = []
            def _fake_post(url, payload, hdrs, timeout=120):
                seen_payloads.append((url, payload))
                return {
                    "choices": [
                        {
                            "message": {
                                "content": '{"summary": "Ensina perspectiva dinâmica e anatomia.", "prompt": "Dynamic dramatic 3-point perspective drawing figure artwork, vibrant chiaroscuro lighting, no text"}'
                            }
                        }
                    ]
                }

            with patch.object(cg, "_http_json", side_effect=_fake_post):
                dp = client.post(
                    "/api/admin/covers/draft-prompt",
                    json={"kind": "course", "target_id": cid, "orientation": "portrait"},
                    headers=headers,
                )
            self.assertEqual(dp.status_code, 200)
            dp_body = dp.get_json()
            self.assertEqual(dp_body["summary"], "Ensina perspectiva dinâmica e anatomia.")
            self.assertIn("3-point perspective", dp_body["prompt"])
            self.assertEqual(dp_body["sources_used"]["transcripts"], 1)
            sent_user = seen_payloads[0][1]["messages"][1]["content"]
            self.assertIn("perspectiva de três pontos", sent_user)

    def test_backup_strips_secrets_and_acervo_restore_preserves_state(self):
        import base64
        import io
        import json
        import sqlite3
        from contextlib import closing
        from zipfile import ZipFile
        from PIL import Image
        import backup as bk
        import fs_sync

        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            data = root / "data"
            data.mkdir(parents=True, exist_ok=True)
            _, client, headers = self._boot_client(data)

            # Seed secrets + non-secret preferences
            from app import app as _flask_app
            import app_state as _as
            secret_keys = {
                "image_api_key": "sk-img-secret-1111",
                "openrouter_api_key": "sk-or-secret-2222",
                "google_translate_api_key": "gt-secret-3333",
                "openai_api_key": "sk-oai-secret-4444",
                "deepseek_api_key": "sk-ds-secret-5555",
            }
            patch_res = client.patch(
                "/api/admin/settings",
                json={
                    "transcript_copy_format": "srt",
                    "image_provider": "openrouter",
                    "image_model": "google/gemini-2.5-flash-image",
                    "image_style": "auto",
                    "image_llm_model": "deepseek/deepseek-chat",
                    "image_use_llm_prompt": True,
                },
                headers=headers,
            )
            self.assertEqual(patch_res.status_code, 200)
            with _flask_app.app_context():
                conn = _as.db()
                for k, v in secret_keys.items():
                    conn.execute(
                        "INSERT OR REPLACE INTO platform_settings (key, value) VALUES (?, ?)",
                        (k, v),
                    )
                conn.commit()

            # Create an internal course and generate a cover via preview_data_url
            f_res = client.post("/api/admin/formations", json={"title": "Formação Backup"}, headers=headers)
            fid = f_res.get_json()["id"]
            t_res = client.post("/api/admin/trails", json={"formation": fid, "title": "Trilha Backup"}, headers=headers)
            tid = t_res.get_json()["id"]
            c_res = client.post("/api/admin/courses", json={"trail_id": tid, "title": "Curso Backup"}, headers=headers)
            cid = c_res.get_json()["id"]

            buf = io.BytesIO()
            Image.new("RGB", (64, 96), (40, 90, 160)).save(buf, format="PNG")
            data_url = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
            cov_res = client.post(
                "/api/admin/covers/generate-target",
                json={"kind": "course", "target_id": cid, "field": "cover", "preview_data_url": data_url},
                headers=headers,
            )
            self.assertEqual(cov_res.status_code, 200)

            # Verify _curso_meta.json and _atelier_assets/ were synced immediately after cover generation
            with _flask_app.app_context():
                conn = _as.db()
                acervo_root = fs_sync.get_acervo_root(conn, _as.DATA, _as.MEDIA)
                crow = conn.execute("SELECT source_folder, cover FROM courses WHERE id=?", (cid,)).fetchone()
                self.assertTrue(crow["source_folder"])
                c_meta_path = Path(crow["source_folder"]) / "_curso_meta.json"
                self.assertTrue(c_meta_path.is_file())
                c_meta = json.loads(c_meta_path.read_text(encoding="utf-8"))
                self.assertTrue(c_meta.get("capa"))
                self.assertTrue((Path(crow["source_folder"]) / c_meta["capa"]).is_file())

                # Verify _acervo_meta.json contains non-secret prefs and NO secret keys
                a_meta_path = acervo_root / "_acervo_meta.json"
                self.assertTrue(a_meta_path.is_file())
                a_meta = json.loads(a_meta_path.read_text(encoding="utf-8"))
                self.assertEqual(a_meta["preferencias"].get("transcript_copy_format"), "srt")
                self.assertEqual(a_meta["preferencias"].get("image_provider"), "openrouter")
                for sk in secret_keys:
                    self.assertNotIn(sk, a_meta["preferencias"])

            # Verify backup.backup() strips ALL 5 API keys from archived SQLite
            zip_out = root / "backup.zip"
            bk.backup(data, zip_out)
            with ZipFile(zip_out) as zf:
                extracted = root / "extracted.sqlite"
                extracted.write_bytes(zf.read("biblioteca.sqlite"))
            with closing(sqlite3.connect(extracted)) as zdb:
                keys_left = {r[0] for r in zdb.execute("SELECT key FROM platform_settings").fetchall()}
            for sk in secret_keys:
                self.assertNotIn(sk, keys_left)
            self.assertIn("image_provider", keys_left)
            self.assertIn("transcript_copy_format", keys_left)

            # Create an external course with a shadow subtitle and hidden_subtitles_json
            ext_dir = root / "TorrentCourse"
            ext_dir.mkdir(parents=True, exist_ok=True)
            (ext_dir / "01 Intro.mp4").write_bytes(b"\x00\x00\x00\x18ftypmp42")
            (ext_dir / "01 Intro.en.srt").write_text("1\n00:00:00,000 --> 00:00:02,000\nBroken EN\n", encoding="utf-8")
            with _flask_app.app_context():
                conn = _as.db()
                ext_cid = conn.execute(
                    "INSERT INTO courses (title, description, source_folder, position, trail_id, uid) VALUES (?, '', ?, 2, ?, 'extuid01')",
                    ("TorrentCourse", str(ext_dir), tid),
                ).lastrowid
                ext_mid = conn.execute(
                    "INSERT INTO modules (course, title, position, uid) VALUES (?, 'Aulas', 1, 'extmod01')",
                    (ext_cid,),
                ).lastrowid
                conn.execute(
                    "INSERT INTO lessons (course, module_id, title, video, position, section, aula_uid, hidden_subtitles_json) VALUES (?, ?, ?, ?, 1, 'Aulas', 'uid-ext-1', ?)",
                    (ext_cid, ext_mid, "01 Intro", str(ext_dir / "01 Intro.mp4"), json.dumps(["01 Intro.en.srt"])),
                )
                shadow_dir = fs_sync.get_external_course_shadow_dir(conn, ext_cid, _as.DATA, _as.MEDIA, create=True)
                (shadow_dir / "01 Intro.pt.srt").write_text("1\n00:00:00,000 --> 00:00:02,000\nPT Shadow\n", encoding="utf-8")
                conn.commit()
                ext_meta_path = fs_sync.write_course_manifest(conn, ext_cid, media_dir=_as.MEDIA)
                self.assertIsNotNone(ext_meta_path)
                ext_meta = json.loads(ext_meta_path.read_text(encoding="utf-8"))
                self.assertTrue(ext_meta.get("is_external"))
                self.assertEqual(ext_meta.get("external_source_folder"), str(ext_dir))
                self.assertEqual(ext_meta["aulas"][0]["hidden_subtitles"], ["01 Intro.en.srt"])
                self.assertIn("01 Intro.pt.srt", ext_meta["aulas"][0]["legendas_shadow_rel_paths"])
                # External torrent folder must never be touched with _curso_meta.json
                self.assertFalse((ext_dir / "_curso_meta.json").exists())

            # Restore Acervo into a brand-new empty DB and verify non-secret prefs + hidden_subtitles_json
            data2 = root / "data2"
            data2.mkdir(parents=True, exist_ok=True)
            _, client2, _ = self._boot_client(data2)
            with _flask_app.app_context():
                conn2 = _as.db()
                fs_sync.restore_from_folder(conn2, acervo_root, _as.DATA, _as.MEDIA)
                restored_settings = {
                    r["key"]: r["value"]
                    for r in conn2.execute("SELECT key, value FROM platform_settings").fetchall()
                }
                self.assertEqual(restored_settings.get("transcript_copy_format"), "srt")
                self.assertEqual(restored_settings.get("image_provider"), "openrouter")
                for sk in secret_keys:
                    self.assertNotIn(sk, restored_settings)
                # External course shadow manifest should have been auto-restored with hidden_subtitles_json!
                hidden_row = conn2.execute(
                    "SELECT hidden_subtitles_json FROM lessons WHERE aula_uid='uid-ext-1'"
                ).fetchone()
                self.assertIsNotNone(hidden_row)
                self.assertEqual(json.loads(hidden_row["hidden_subtitles_json"]), ["01 intro.en.srt"])

    def test_external_course_rename_persists_across_live_sync_without_duplicates(self):
        import json
        import fs_sync
        import live_sync

        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            data = root / "data"
            data.mkdir(parents=True, exist_ok=True)
            _, client, headers = self._boot_client(data)

            ext_dir = root / "course"
            ext_dir.mkdir(parents=True, exist_ok=True)
            (ext_dir / "01 Intro.mp4").write_bytes(b"\x00\x00\x00\x18ftypmp42")

            f_res = client.post("/api/admin/formations", json={"title": "Desenho"}, headers=headers)
            fid = f_res.get_json()["id"]
            t_res = client.post("/api/admin/trails", json={"formation": fid, "title": "Geral"}, headers=headers)
            tid = t_res.get_json()["id"]

            from app import app as _flask_app
            import app_state as _as
            with _flask_app.app_context():
                conn = _as.db()
                cid, _, _ = fs_sync._upsert_course_from_disk(conn, ext_dir, tid, _as.MEDIA)
                conn.commit()
                orig_uid = conn.execute("SELECT uid FROM courses WHERE id=?", (cid,)).fetchone()["uid"]
                self.assertEqual(conn.execute("SELECT title FROM courses WHERE id=?", (cid,)).fetchone()["title"], "course")

            # Rename via API just like the admin UI
            new_title = "Master Figure Drawing: Capturing Natural Anatomy from Every Angle"
            up = client.patch(f"/api/admin/courses/{cid}", json={"title": new_title}, headers=headers)
            self.assertEqual(up.status_code, 200)

            with _flask_app.app_context():
                conn = _as.db()
                acervo_root = fs_sync.get_acervo_root(conn, _as.DATA, _as.MEDIA)
                ext_root = acervo_root / fs_sync.EXTERNAL_SHADOW_DIR_NAME
                uid_short = orig_uid[:8]
                matching_dirs_1 = [d for d in ext_root.iterdir() if d.is_dir() and d.name.endswith(f"[{uid_short}]")]
                self.assertEqual(len(matching_dirs_1), 1)
                self.assertFalse((ext_dir / "_curso_meta.json").exists())

                # Run live_sync (the exact background loop that used to revert the title & spawn new UIDs)
                live_sync.run_live_acervo_sync(conn, _as.DATA, _as.MEDIA, force=True)
                crow = conn.execute("SELECT uid, title FROM courses WHERE id=?", (cid,)).fetchone()
                self.assertEqual(crow["uid"], orig_uid)
                self.assertEqual(crow["title"], new_title)

                # Even calling _upsert_course_from_disk without manifest_dir must preserve DB title & UID
                fs_sync._upsert_course_from_disk(conn, ext_dir, tid, _as.MEDIA, manifest_dir=None)
                crow2 = conn.execute("SELECT uid, title FROM courses WHERE id=?", (cid,)).fetchone()
                self.assertEqual(crow2["uid"], orig_uid)
                self.assertEqual(crow2["title"], new_title)

                # Rename a second time -> must reuse the same shadow folder (no duplicate dir)
                second_title = "Master Figure Drawing (Edição Revisada)"
            up2 = client.patch(f"/api/admin/courses/{cid}", json={"title": second_title}, headers=headers)
            self.assertEqual(up2.status_code, 200)
            with _flask_app.app_context():
                conn = _as.db()
                live_sync.run_live_acervo_sync(conn, _as.DATA, _as.MEDIA, force=True)
                crow3 = conn.execute("SELECT uid, title FROM courses WHERE id=?", (cid,)).fetchone()
                self.assertEqual(crow3["uid"], orig_uid)
                self.assertEqual(crow3["title"], second_title)
                matching_dirs_2 = [d for d in ext_root.iterdir() if d.is_dir() and d.name.endswith(f"[{uid_short}]")]
                self.assertEqual(len(matching_dirs_2), 1)
                meta = json.loads((matching_dirs_2[0] / "_curso_meta.json").read_text(encoding="utf-8"))
                self.assertEqual(meta["titulo_original"], second_title)

    def test_external_course_assets_and_attachments_stay_in_acervo(self):
        import base64
        import io
        from PIL import Image
        import fs_sync

        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            data = root / "data"
            data.mkdir(parents=True, exist_ok=True)
            _, client, headers = self._boot_client(data)

            ext_dir = root / "TorrentExt"
            ext_dir.mkdir(parents=True, exist_ok=True)
            (ext_dir / "01 Intro.mp4").write_bytes(b"\x00\x00\x00\x18ftypmp42")

            f_res = client.post("/api/admin/formations", json={"title": "Desenho"}, headers=headers)
            fid = f_res.get_json()["id"]
            t_res = client.post("/api/admin/trails", json={"formation": fid, "title": "Geral"}, headers=headers)
            tid = t_res.get_json()["id"]

            from app import app as _flask_app
            import app_state as _as
            with _flask_app.app_context():
                conn = _as.db()
                cid, _, _ = fs_sync._upsert_course_from_disk(conn, ext_dir, tid, _as.MEDIA)
                lid = conn.execute("SELECT id FROM lessons WHERE course=? LIMIT 1", (cid,)).fetchone()["id"]
                conn.commit()
                acervo_root = fs_sync.get_acervo_root(conn, _as.DATA, _as.MEDIA)

            # 1) Generate AI cover -> must live in Acervo/_Externos/.../_atelier_assets/, NEVER in ext_dir
            buf = io.BytesIO()
            Image.new("RGB", (64, 96), (20, 120, 90)).save(buf, format="PNG")
            data_url = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
            cov = client.post(
                "/api/admin/covers/generate-target",
                json={"kind": "course", "target_id": cid, "field": "cover", "preview_data_url": data_url},
                headers=headers,
            )
            self.assertEqual(cov.status_code, 200)
            self.assertFalse((ext_dir / "_atelier_assets").exists())
            self.assertFalse((ext_dir / "_curso_meta.json").exists())

            with _flask_app.app_context():
                conn = _as.db()
                crow = conn.execute("SELECT cover FROM courses WHERE id=?", (cid,)).fetchone()
                self.assertTrue(fs_sync.is_under_dir(crow["cover"], acervo_root / fs_sync.EXTERNAL_SHADOW_DIR_NAME))
                self.assertTrue(Path(crow["cover"]).is_file())

            # 2) Upload a lesson attachment -> must go into Acervo/_Externos/, NEVER into ext_dir
            att_res = client.post(
                f"/api/admin/lessons/{lid}/resources",
                data={"assets": (io.BytesIO(b"%PDF-1.4 fake"), "guia.pdf")},
                content_type="multipart/form-data",
                headers=headers,
            )
            self.assertEqual(att_res.status_code, 201)
            self.assertEqual(list(ext_dir.glob("*.pdf")), [])
            with _flask_app.app_context():
                conn = _as.db()
                rrow = conn.execute("SELECT path FROM resources WHERE lesson=?", (lid,)).fetchone()
                self.assertTrue(fs_sync.is_under_dir(rrow["path"], acervo_root / fs_sync.EXTERNAL_SHADOW_DIR_NAME))
                self.assertTrue(Path(rrow["path"]).is_file())

            # 3) Legacy asset sitting in <ext_dir>/_atelier_assets/ -> migrated (copied) into Acervo/_Externos/
            legacy_assets = ext_dir / "_atelier_assets"
            legacy_assets.mkdir(parents=True, exist_ok=True)
            legacy_hcover = legacy_assets / "course_hcover.webp"
            Image.new("RGB", (96, 64), (180, 60, 40)).save(legacy_hcover, format="WEBP")
            with _flask_app.app_context():
                conn = _as.db()
                conn.execute("UPDATE courses SET horizontal_cover=? WHERE id=?", (str(legacy_hcover), cid))
                conn.commit()
                fs_sync.consolidate_course_assets(conn, cid, _as.DATA, _as.MEDIA)
                new_hcover = conn.execute("SELECT horizontal_cover FROM courses WHERE id=?", (cid,)).fetchone()["horizontal_cover"]
                self.assertTrue(fs_sync.is_under_dir(new_hcover, acervo_root / fs_sync.EXTERNAL_SHADOW_DIR_NAME))
                self.assertTrue(Path(new_hcover).is_file())
                # Original external file is untouched (read-only safety for torrent seeding)
                self.assertTrue(legacy_hcover.is_file())

    def test_gpu_hardware_selection_and_endpoints(self):
        import gpu_backend as gb

        # AMD RX 5700 with Vulkan -> selects vulkan (no CUDA/ROCm needed)
        vendor, backend, primary = gb.select_recommended_backend(
            [{"name": "AMD Radeon RX 5700", "vendor": "amd"}],
            {"available": True, "devices": [{"name": "AMD Radeon RX 5700", "vendor": "amd"}]},
            {"available": False, "gpu_name": ""},
        )
        self.assertEqual((vendor, backend), ("amd", "vulkan"))
        self.assertIn("RX 5700", primary["name"])

        # NVIDIA RTX -> selects cuda
        vendor, backend, _ = gb.select_recommended_backend(
            [{"name": "NVIDIA GeForce RTX 4070", "vendor": "nvidia"}],
            {"available": True, "devices": []},
            {"available": True, "gpu_name": "NVIDIA GeForce RTX 4070"},
        )
        self.assertEqual((vendor, backend), ("nvidia", "cuda"))

        # AMD without Vulkan -> safe CPU fallback
        vendor, backend, _ = gb.select_recommended_backend(
            [{"name": "AMD Radeon RX 5700", "vendor": "amd"}],
            {"available": False, "devices": []},
            {"available": False, "gpu_name": ""},
        )
        self.assertEqual((vendor, backend), ("amd", "cpu"))

        # No GPU -> cpu
        vendor, backend, _ = gb.select_recommended_backend([], {"available": False, "devices": []}, {"available": False})
        self.assertEqual((vendor, backend), ("cpu", "cpu"))

        # Verify pinned download specs differ cleanly by hardware
        self.assertIn("vulkan", gb.get_backend_dependency_spec("vulkan")["url"].lower())
        self.assertIn("cuda", gb.get_backend_dependency_spec("cuda")["url"].lower())
        self.assertIn("whisper-bin-x64.zip", gb.get_backend_dependency_spec("cpu")["url"].lower())

        # API endpoint check
        with tempfile.TemporaryDirectory() as temporary:
            data = Path(temporary) / "data"
            data.mkdir(parents=True, exist_ok=True)
            _, client, headers = self._boot_client(data)
            r = client.get("/api/admin/subtitles/gpu-status", headers=headers)
            self.assertEqual(r.status_code, 200)
            body = r.get_json()
            self.assertTrue(body["ok"])
            self.assertIn(body["gpu"]["recommended_backend"], {"vulkan", "cuda", "cpu"})
            self.assertIn("sources", body["gpu"])

    def test_subtitle_studio_endpoints_generation_fallback_and_queue(self):
        from types import SimpleNamespace
        from unittest.mock import patch
        import subtitle_generator as sg
        import subtitle_jobs as sj

        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            data = root / "data"
            data.mkdir(parents=True, exist_ok=True)
            _, client, headers = self._boot_client(data)

            vid_bytes = self._sample_video_bytes(root)
            fake_exe = root / "AutoSubs.exe"
            fake_exe.write_text("stub", encoding="utf-8")

            course_root = root / "Acervo" / "Formação IA" / "Curso Prompting"
            mod_dir = course_root / "01 - Fundamentos"
            mod_dir.mkdir(parents=True, exist_ok=True)
            v1 = mod_dir / "01 - Intro.mp4"
            v2 = mod_dir / "02 - Prática.mp4"
            v1.write_bytes(vid_bytes)
            v2.write_bytes(vid_bytes)

            # Configure Acervo root so this test exercises in-place Acervo management
            client.patch("/api/admin/acervo/root", json={"folder": str(root / "Acervo")}, headers=headers)
            from app import app as _flask_app
            import app_state as _as
            with _flask_app.app_context():
                _as.db().execute(
                    "INSERT INTO platform_settings(key, value) VALUES('acervo_root', ?) "
                    "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                    (str(root / "Acervo"),),
                )
                _as.db().commit()

            imp = client.post(
                "/api/admin/courses/import-folder",
                json={"folder": str(root / "Acervo" / "Formação IA"), "scope": "formation"},
                headers=headers,
            )
            self.assertEqual(imp.status_code, 201)
            cat = client.get("/api/admin/catalog", headers=headers).get_json()
            course_id = next(c["id"] for c in cat["courses"] if c["title"] == "Curso Prompting")
            formation_id = next(f["id"] for f in cat["formations"] if f["title"] == "Formação IA")

            # Settings GET & PATCH
            patch_res = client.patch(
                "/api/admin/subtitles/settings",
                json={
                    "autosubs_exe_path": str(fake_exe),
                    "autosubs_model": "small",
                    "autosubs_lang": "en",
                    "autosubs_engine": "autosubs",
                    "subtitle_translate_provider": "google_free",
                    "google_translate_api_key": "secret-xyz-1234",
                },
                headers=headers,
            )
            self.assertEqual(patch_res.status_code, 200)
            st_data = client.get("/api/admin/subtitles/settings").get_json()["settings"]
            self.assertTrue(st_data["autosubs_available"])
            self.assertEqual(st_data["google_translate_api_key_hint"], "••••1234")
            self.assertNotIn("google_translate_api_key", st_data)

            # Test AutoSubs --version endpoint
            with patch.object(
                sg.subprocess,
                "run",
                return_value=SimpleNamespace(returncode=0, stdout="AutoSubs CLI 3.1.0", stderr=""),
            ):
                chk = client.post("/api/admin/subtitles/test-autosubs", json={"exe_path": str(fake_exe)}, headers=headers).get_json()
                self.assertTrue(chk["ok"])
                self.assertIn("3.1.0", chk["version"])

            # Course status starts as 'none' for both lessons
            tree0 = client.get(f"/api/admin/subtitles/course/{course_id}").get_json()
            self.assertEqual([l["status_badge"] for l in tree0["lessons"]], ["none", "none"])
            lesson1_id = tree0["lessons"][0]["id"]

            # Enqueue batch generation (lesson 1 succeeds via AutoSubs; lesson 2 triggers faster-whisper fallback)
            def fake_stream(cmd, *args, on_stderr_line=None, **kwargs):
                cmd_str = " ".join(str(x) for x in cmd)
                if "01 - Intro.mp4" in cmd_str:
                    if on_stderr_line:
                        on_stderr_line("autosubs: preparing...")
                        on_stderr_line("autosubs: analysing...")
                        on_stderr_line("Transcribing [████░░░░] 50%")
                        on_stderr_line("autosubs: finishing...")
                    out_arg = Path(cmd[cmd.index("-o") + 1])
                    out_arg.write_text("1\n00:00:00,000 --> 00:00:02,000\nWelcome lesson one.\n", encoding="utf-8")
                    return 0, "", ""
                return 1, "", '{"error": "simulated autosubs failure"}'

            def fake_gen_subprocess(cmd, *args, **kwargs):
                # ffmpeg fallback PCM output (1 second of silence float32 little-endian)
                import numpy as np
                pcm = np.zeros(1600, dtype="<f4").tobytes()
                return SimpleNamespace(returncode=0, stdout=pcm, stderr=b"")

            class FakeWhisperModel:
                def __init__(self, *args, **kwargs):
                    pass

                def transcribe(self, audio, vad_filter=True, language=None):
                    return [SimpleNamespace(start=0.0, end=2.2, text="Practice lesson two.")], None

            fake_fw = SimpleNamespace(WhisperModel=FakeWhisperModel)
            with (
                patch.object(sg, "_stream_subprocess", side_effect=fake_stream),
                patch.object(sg.subprocess, "run", side_effect=fake_gen_subprocess),
                patch.dict(sys.modules, {"faster_whisper": fake_fw}),
            ):
                # Use auto order with whisper_cpp failing so we test AutoSubs -> faster-whisper fallback
                client.patch("/api/admin/subtitles/settings", json={"autosubs_engine": "auto"}, headers=headers)
                with patch.object(sg, "_generate_with_whisper_cpp", side_effect=RuntimeError("skip wcpp in test")):
                    gen_res = client.post(
                        "/api/admin/subtitles/enqueue",
                        json={"kind": "generate", "course_id": course_id, "model": "small", "source_lang": "en", "skip_existing": True, "sync": True},
                        headers=headers,
                    )
            self.assertEqual(gen_res.status_code, 201)
            self.assertEqual(gen_res.get_json()["enqueued"], 2)
            self.assertTrue((mod_dir / "01 - Intro.en.srt").is_file())
            self.assertTrue((mod_dir / "02 - Prática.en.srt").is_file())

            # Real-time progress parser unit checks
            self.assertEqual(sg._parse_whisper_cpp_progress("whisper_print_progress_callback: progress =  42%"), 42)
            self.assertEqual(sg._parse_autosubs_stage("autosubs: analysing...")[1], "AutoSubs: analisando fala e transcrevendo na GPU...")
            self.assertEqual(sg._parse_autosubs_progress_line("Transcribing [████░░░░] 50%"), 50.0)

            tree1 = client.get(f"/api/admin/subtitles/course/{course_id}").get_json()
            self.assertEqual([l["status_badge"] for l in tree1["lessons"]], ["original", "original"])

            # Strict selection scoping checks:
            # 1) Passing empty lesson_ids with course_id MUST NOT fall back to entire course.
            bad_sel = client.post(
                "/api/admin/subtitles/enqueue",
                json={"kind": "translate", "lesson_ids": [], "course_id": course_id, "target_lang": "pt"},
                headers=headers,
            )
            self.assertEqual(bad_sel.status_code, 400)

            # 2) Passing 1 lesson_id (even alongside course_id) MUST enqueue ONLY that 1 lesson.
            import subtitle_translator as st_mod
            with patch.object(
                st_mod,
                "_google_translate_array_endpoint",
                lambda texts, src, tgt, **kw: [f"ES: {t}" for t in texts],
            ):
                one_sel = client.post(
                    "/api/admin/subtitles/enqueue",
                    json={
                        "kind": "translate",
                        "lesson_id": lesson1_id,
                        "course_id": course_id,
                        "provider": "google_free",
                        "source_lang": "en",
                        "target_lang": "es",
                        "skip_existing": False,
                        "sync": True,
                    },
                    headers=headers,
                )
            self.assertEqual(one_sel.status_code, 201)
            one_body = one_sel.get_json()
            self.assertEqual(one_body["scope"], "lessons")
            self.assertEqual(one_body["enqueued"], 1)
            self.assertEqual(one_body["lesson_ids_queued"], [lesson1_id])
            tree_after_one = client.get(f"/api/admin/subtitles/course/{course_id}").get_json()
            self.assertEqual([l["status_badge"] for l in tree_after_one["lessons"]], ["translated", "original"])
            self.assertTrue((mod_dir / "01 - Intro.es.srt").is_file())
            self.assertFalse((mod_dir / "02 - Prática.es.srt").is_file())

            # Batch translate formation to PT via google_free (mocked translate_a/t array endpoint)
            with patch.object(
                st_mod,
                "_google_translate_array_endpoint",
                lambda texts, src, tgt, **kw: [f"PT: {t}" for t in texts],
            ):
                tr_res = client.post(
                    "/api/admin/subtitles/enqueue",
                    json={
                        "kind": "translate",
                        "formation_id": formation_id,
                        "provider": "google_free",
                        "source_lang": "en",
                        "target_lang": "pt",
                        "skip_existing": True,
                        "sync": True,
                    },
                    headers=headers,
                )
            self.assertEqual(tr_res.status_code, 201)
            self.assertEqual(tr_res.get_json()["enqueued"], 2)
            self.assertTrue((mod_dir / "01 - Intro.pt.srt").is_file())
            self.assertTrue((mod_dir / "02 - Prática.pt.srt").is_file())
            pt_text = (mod_dir / "01 - Intro.pt.srt").read_text(encoding="utf-8")
            self.assertIn("00:00:00,000 --> 00:00:02,000", pt_text)
            self.assertIn("PT: Welcome lesson one.", pt_text)

            # Live smoke test endpoint (mocked)
            with patch.object(
                st_mod,
                "_google_translate_array_endpoint",
                lambda texts, src, tgt, **kw: ["Olá mundo" for _ in texts],
            ):
                tt_res = client.post(
                    "/api/admin/subtitles/test-translator",
                    json={"provider": "google_free", "source_lang": "en", "target_lang": "pt"},
                    headers=headers,
                ).get_json()
            self.assertTrue(tt_res["ok"])
            self.assertEqual(tt_res["sample_out"], "Olá mundo")

            tree2 = client.get(f"/api/admin/subtitles/course/{course_id}").get_json()
            self.assertEqual([l["status_badge"] for l in tree2["lessons"]], ["translated", "translated"])

            # Manifest updated with generated/translated subtitle files
            meta = json.loads((course_root / "_curso_meta.json").read_text(encoding="utf-8"))
            all_meta_subs = []
            for les in meta.get("aulas", []):
                if les.get("legenda_rel_path"):
                    all_meta_subs.append(les["legenda_rel_path"])
                all_meta_subs.extend(les.get("legendas_rel_paths", []))
            self.assertTrue(any("01 - Intro.en.srt" in s for s in all_meta_subs))
            self.assertTrue(any("01 - Intro.pt.srt" in s for s in all_meta_subs))

            # Skip already translated when skip_existing=True
            dup_tr = client.post(
                "/api/admin/subtitles/enqueue",
                json={
                    "kind": "translate",
                    "course_id": course_id,
                    "provider": "google_free",
                    "source_lang": "en",
                    "target_lang": "pt",
                    "skip_existing": True,
                    "sync": True,
                },
                headers=headers,
            ).get_json()
            self.assertEqual(dup_tr["enqueued"], 0)
            self.assertEqual(dup_tr["skipped"], 2)

            # Queue pause / enqueue / cancel / clear / resume lifecycle
            try:
                self.assertEqual(client.post("/api/admin/subtitles/queue/pause", headers=headers).status_code, 200)
                q_enq = client.post(
                    "/api/admin/subtitles/enqueue",
                    json={"kind": "generate", "lesson_id": lesson1_id, "skip_existing": False},
                    headers=headers,
                )
                self.assertEqual(q_enq.status_code, 201)
                q_state = client.get("/api/admin/subtitles/queue").get_json()
                self.assertTrue(q_state["paused"])
                self.assertGreaterEqual(q_state["queued_count"], 1)

                c_res = client.post("/api/admin/subtitles/queue/cancel", json={}, headers=headers).get_json()
                self.assertGreaterEqual(c_res["cancelled"], 1)
                clr = client.post("/api/admin/subtitles/queue/clear", headers=headers).get_json()
                self.assertGreaterEqual(clr["cleared"], 1)
            finally:
                client.post("/api/admin/subtitles/queue/resume", headers=headers)
                self.assertFalse(client.get("/api/admin/subtitles/queue").get_json()["paused"])
                with sj._STATE_LOCK:
                    sj._PAUSED = False
                    sj._WORKER_DB_PATH = None
                    sj._WAKE_COND.notify_all()
                import time
                time.sleep(0.1)

            # Selective bulk delete: remove only EN across selected lesson1, leaving PT intact
            del_en = client.post(
                "/api/admin/subtitles/delete-bulk",
                json={"lesson_ids": [lesson1_id], "lang": "en", "clear_db": True},
                headers=headers,
            ).get_json()
            self.assertTrue(del_en["ok"])
            self.assertEqual(del_en["deleted_count"], 1)
            self.assertFalse((mod_dir / "01 - Intro.en.srt").is_file())
            self.assertTrue((mod_dir / "01 - Intro.pt.srt").is_file())

            # Full course bulk delete (all languages)
            del_all = client.post(
                "/api/admin/subtitles/delete-bulk",
                json={"course_id": course_id, "lang": "all", "clear_db": True},
                headers=headers,
            ).get_json()
            self.assertTrue(del_all["ok"])
            self.assertGreaterEqual(del_all["deleted_count"], 2)
            self.assertFalse((mod_dir / "01 - Intro.pt.srt").is_file())
            self.assertFalse((mod_dir / "02 - Prática.pt.srt").is_file())

    def test_external_folder_isolation_and_idx_support(self):
        from unittest.mock import patch
        import subtitle_translator as st_mod

        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            data = root / "dados"
            data.mkdir(parents=True, exist_ok=True)
            acervo = data / "Acervo"
            acervo.mkdir(parents=True, exist_ok=True)
            _, client, headers = self._boot_client(data)

            ext_course = root / "CursoExterno"
            ext_course.mkdir(parents=True, exist_ok=True)
            vid_bytes = self._sample_video_bytes(root)
            (ext_course / "01 - Aula Coreana.mp4").write_bytes(vid_bytes)
            (ext_course / "01 - Aula Coreana.en.srt").write_text(
                "1\n00:00:00,000 --> 00:00:01,000\nHello from external folder!\n",
                encoding="utf-8",
            )
            (ext_course / "01 - Aula Coreana.idx").write_text(
                "# VobSub index\nid: ko, index: 0\ntimestamp: 00:00:00:500, filepos: 000000000\n",
                encoding="utf-8",
            )
            (ext_course / "01 - Aula Coreana.sub").write_bytes(b"\x00\x01\x02\x03")

            snap_before = {p.name: p.read_bytes() for p in sorted(ext_course.iterdir())}

            imp = client.post(
                "/api/admin/courses/import-folder",
                json={"folder": str(ext_course), "scope": "course"},
                headers=headers,
            )
            self.assertEqual(imp.status_code, 201)
            cid = client.get("/api/admin/catalog", headers=headers).get_json()["courses"][0]["id"]
            tree = client.get(f"/api/admin/subtitles/course/{cid}", headers=headers).get_json()
            self.assertTrue(tree["course"]["is_external"])
            lesson = tree["lessons"][0]
            lid = lesson["id"]

            idx_track = next(t for t in lesson["tracks"] if t["ext"] == ".idx")
            ext_srt_track = next(t for t in lesson["tracks"] if t["ext"] == ".srt")
            self.assertEqual(idx_track["lang"], "ko")
            self.assertTrue(idx_track["is_bitmap"])
            self.assertTrue(idx_track["has_paired_sub"])
            self.assertTrue(idx_track["external"])

            # Translate -> saved in Acervo/_Externos (mocked native array endpoint translate_a/t)
            with patch.object(
                st_mod,
                "_google_translate_array_endpoint",
                lambda texts, src, tgt, **kw: [f"Olá da pasta externa!" for _ in texts],
            ):
                tr_res = client.post(
                    "/api/admin/subtitles/enqueue",
                    json={
                        "kind": "translate",
                        "lesson_id": lid,
                        "provider": "google_free",
                        "source_lang": "en",
                        "target_lang": "pt",
                        "sync": True,
                    },
                    headers=headers,
                )
                self.assertEqual(tr_res.status_code, 201)

            # Upload -> saved in Acervo/_Externos
            up_res = client.post(
                f"/api/admin/subtitles/lesson/{lid}/upload",
                data={"file": (io.BytesIO(b"1\n00:00:00,000 --> 00:00:01,000\nHola!\n"), "extra.es.srt"), "lang": "es"},
                headers=headers,
                content_type="multipart/form-data",
            )
            self.assertEqual(up_res.status_code, 201)

            # Retag external -> copied into Acervo/_Externos
            rt_res = client.post(
                f"/api/admin/subtitles/lesson/{lid}/retag",
                json={"track_path": ext_srt_track["path"], "new_lang": "fr"},
                headers=headers,
            )
            self.assertEqual(rt_res.status_code, 200)
            self.assertTrue(rt_res.get_json()["copied_to_acervo"])

            # Delete external -> hides in DB only (200), NEVER deletes/modifies file in external torrent folder!
            del_res = client.delete(
                f"/api/admin/subtitles/lesson/{lid}/track",
                json={"track_path": ext_srt_track["path"]},
                headers=headers,
            )
            self.assertEqual(del_res.status_code, 200)
            del_body = del_res.get_json()
            self.assertTrue(del_body["hidden_in_db"])
            self.assertEqual(del_body["deleted"], [])
            self.assertEqual(del_body["hidden_external"], [ext_srt_track["name"]])
            self.assertTrue(Path(ext_srt_track["path"]).is_file())
            self.assertEqual(
                {p.name: p.read_bytes() for p in sorted(ext_course.iterdir())},
                snap_before,
            )
            # Hidden track must NOT appear in Admin tree
            tree_hidden = client.get(f"/api/admin/subtitles/course/{cid}", headers=headers).get_json()
            self.assertEqual(tree_hidden["course"]["hidden_external_count"], 1)
            self.assertFalse(any(t["path"] == ext_srt_track["path"] for t in tree_hidden["lessons"][0]["tracks"]))

            # Restore external -> auto-detects hidden external track right back!
            rest_res = client.post(
                "/api/admin/subtitles/restore-external",
                json={"lesson_id": lid},
                headers=headers,
            )
            self.assertEqual(rest_res.status_code, 200)
            self.assertEqual(rest_res.get_json()["restored_count"], 1)
            tree_restored = client.get(f"/api/admin/subtitles/course/{cid}", headers=headers).get_json()
            self.assertEqual(tree_restored["course"]["hidden_external_count"], 0)
            self.assertTrue(any(t["path"] == ext_srt_track["path"] for t in tree_restored["lessons"][0]["tracks"]))

            # Duplicate-filename workflow: upload a fixed EN copy with the SAME filename as the broken torrent EN.
            fixed_en_bytes = b"1\n00:00:00,000 --> 00:00:02,000\nFixed English subtitle from AI script!\n"
            up_fixed = client.post(
                f"/api/admin/subtitles/lesson/{lid}/upload",
                data={"file": (io.BytesIO(fixed_en_bytes), "01 - Aula Coreana.en.srt"), "lang": "en"},
                headers=headers,
                content_type="multipart/form-data",
            )
            self.assertEqual(up_fixed.status_code, 201)
            tree_dup = client.get(f"/api/admin/subtitles/course/{cid}", headers=headers).get_json()
            en_tracks = [t for t in tree_dup["lessons"][0]["tracks"] if t["name"] == "01 - Aula Coreana.en.srt"]
            self.assertEqual(len(en_tracks), 2)
            ext_en = next(t for t in en_tracks if t["external"])
            acervo_en = next(t for t in en_tracks if not t["external"])

            # Player track list must disambiguate duplicate filenames via &src=acervo / &src=ext
            from app import app as _flask_app
            import app_state as _as
            with _flask_app.app_context():
                lrow = _as.db().execute("SELECT * FROM lessons WHERE id=?", (lid,)).fetchone()
                sdir = Path(tree_dup["course"]["shadow_dir"])
                student_tracks = st_mod.build_student_subtitle_tracks(lrow, course_dir=ext_course, shadow_dir=sdir)
                dup_student = [t for t in student_tracks if t["name"] == "01 - Aula Coreana.en.srt"]
                self.assertEqual(len(dup_student), 2)
                urls = {t["url"] for t in dup_student}
                self.assertTrue(any("src=acervo" in u for u in urls))
                self.assertTrue(any("src=ext" in u for u in urls))

            # Hiding the broken external EN while passing BOTH track_path and track_name MUST keep the fixed Acervo EN!
            hide_dup = client.delete(
                f"/api/admin/subtitles/lesson/{lid}/track",
                json={"track_path": ext_en["path"], "track_name": ext_en["name"]},
                headers=headers,
            )
            self.assertEqual(hide_dup.status_code, 200)
            self.assertTrue(hide_dup.get_json()["hidden_in_db"])
            self.assertEqual(hide_dup.get_json()["deleted"], [])
            self.assertTrue(Path(acervo_en["path"]).is_file())
            self.assertTrue(Path(ext_en["path"]).is_file())

            # Translating EN -> PT now MUST read from the fixed Acervo EN (not the hidden broken external EN).
            seen_texts = []
            def _capture_translate(texts, src, tgt, **kw):
                seen_texts.extend(texts)
                return ["Legenda em inglês corrigida pelo script de IA!" for _ in texts]

            with patch.object(st_mod, "_google_translate_array_endpoint", side_effect=_capture_translate):
                tr_fixed = client.post(
                    "/api/admin/subtitles/enqueue",
                    json={
                        "kind": "translate",
                        "lesson_id": lid,
                        "provider": "google_free",
                        "source_lang": "en",
                        "target_lang": "pt",
                        "skip_existing": False,
                        "sync": True,
                    },
                    headers=headers,
                )
            self.assertEqual(tr_fixed.status_code, 201)
            self.assertTrue(any("Fixed English subtitle" in t for t in seen_texts))
            self.assertFalse(any("Hello from external folder" in t for t in seen_texts))

            # External torrent folder remains 100% untouched byte-for-byte
            self.assertEqual(
                {p.name: p.read_bytes() for p in sorted(ext_course.iterdir())},
                snap_before,
            )

            # Translate bitmap .idx directly -> auto-triggers VobSub OCR decoder (fails gracefully on stub .sub)
            idx_tr = client.post(
                "/api/admin/subtitles/enqueue",
                json={
                    "kind": "translate",
                    "lesson_id": lid,
                    "provider": "google_free",
                    "source_file": idx_track["path"],
                    "target_lang": "pt",
                    "skip_existing": False,
                    "sync": True,
                },
                headers=headers,
            )
            self.assertEqual(idx_tr.status_code, 201)
            job0 = client.get("/api/admin/subtitles/queue", headers=headers).get_json()["jobs"][0]
            self.assertEqual(job0["status"], "error")
            self.assertIn("decodificar", job0["detail"].lower())

            # Strict source_lang guard: requesting 'ja' when only EN/KO/ES/FR exist MUST NOT silently pick another language!
            miss_tr = client.post(
                "/api/admin/subtitles/enqueue",
                json={
                    "kind": "translate",
                    "lesson_id": lid,
                    "provider": "google_free",
                    "source_lang": "ja",
                    "target_lang": "pt",
                    "skip_existing": False,
                    "sync": True,
                },
                headers=headers,
            )
            self.assertEqual(miss_tr.status_code, 201)
            job_miss = client.get("/api/admin/subtitles/queue", headers=headers).get_json()["jobs"][0]
            self.assertEqual(job_miss["status"], "error")
            self.assertIn("JA", job_miss["detail"])

            # Student subtitle tracks MUST include playable .idx track alongside .srt!
            lesson_api = client.get(f"/api/student/lessons/{lid}", headers=headers).get_json()
            stu_tracks = lesson_api["lesson"]["subtitle_tracks"]
            self.assertTrue(any(t["ext"] == ".idx" and "(IDX)" in t["label"] for t in stu_tracks), stu_tracks)

            # External folder MUST remain 100% untouched
            snap_after = {p.name: p.read_bytes() for p in sorted(ext_course.iterdir())}
            self.assertEqual(snap_before, snap_after)

            shadow_files = {p.name for p in (acervo / "_Externos").rglob("*") if p.is_file()}
            self.assertTrue(any(n.endswith(".pt.srt") for n in shadow_files))
            self.assertTrue(any(n.endswith(".es.srt") for n in shadow_files))
            self.assertTrue(any(n.endswith(".fr.srt") for n in shadow_files))
            self.assertIn("_curso_meta.json", shadow_files)

    def test_openai_gpt_and_deepseek_providers_any_language_pair(self):
        from unittest.mock import patch
        import subtitle_translator as st_mod

        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            data = root / "dados"
            data.mkdir(parents=True, exist_ok=True)
            _, client, headers = self._boot_client(data)

            # Settings persist GPT & DeepSeek keys masked (never leaked raw)
            patch_res = client.patch(
                "/api/admin/subtitles/settings",
                json={
                    "subtitle_translate_provider": "openai_gpt",
                    "openai_api_key": "sk-test-openai-9876",
                    "openai_model": "gpt-4o",
                    "deepseek_api_key": "sk-test-deep-5432",
                    "deepseek_model": "deepseek-reasoner",
                },
                headers=headers,
            )
            self.assertEqual(patch_res.status_code, 200)
            st_data = client.get("/api/admin/subtitles/settings").get_json()
            self.assertEqual(st_data["settings"]["subtitle_translate_provider"], "openai_gpt")
            self.assertEqual(st_data["settings"]["openai_api_key_hint"], "••••9876")
            self.assertEqual(st_data["settings"]["openai_model"], "gpt-4o")
            self.assertEqual(st_data["settings"]["deepseek_api_key_hint"], "••••5432")
            self.assertEqual(st_data["settings"]["deepseek_model"], "deepseek-reasoner")
            self.assertNotIn("openai_api_key", st_data["settings"])
            self.assertNotIn("deepseek_api_key", st_data["settings"])
            self.assertGreaterEqual(len(st_data["openai_models"]), 2)
            self.assertGreaterEqual(len(st_data["deepseek_models"]), 2)

            # Verify shield_v5 tag separation + dynamic X->Y prompt + reasoner omits temperature
            captured = []

            class FakeResp:
                def __init__(self, body_dict):
                    self._raw = json.dumps(body_dict).encode("utf-8")

                def read(self):
                    return self._raw

                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    return False

            def fake_urlopen(req, timeout=90):
                payload = json.loads(req.data.decode("utf-8"))
                captured.append((req.full_url, payload))
                sent = json.loads(payload["messages"][1]["content"])
                if len(sent) == 1:
                    body = ["Olá teste!"]
                else:
                    body = ["<i>Olá, aula de hoje!</i>", "{\\an8}Equilíbrio é essencial."]
                return FakeResp(
                    {"choices": [{"message": {"content": "```json\n" + json.dumps(body, ensure_ascii=False) + "\n```"}}]}
                )

            ko_srt = (
                "1\n00:00:01,000 --> 00:00:04,000\n<i>안녕하세요!</i>\n\n"
                "2\n00:00:05,000 --> 00:00:08,000\n{\\an8}균형이 중요합니다.\n"
            )
            with patch.object(st_mod, "urlopen", side_effect=fake_urlopen):
                out_gpt, cnt_g = st_mod.translate_srt_content(
                    ko_srt,
                    source_lang="ko",
                    target_lang="pt",
                    provider="openai_gpt",
                    openai_api_key="sk-fake",
                    openai_model="gpt-4o-mini",
                )
                out_ds, cnt_d = st_mod.translate_srt_content(
                    ko_srt,
                    source_lang="ja",
                    target_lang="es",
                    provider="deepseek",
                    deepseek_api_key="sk-fake-ds",
                    deepseek_model="deepseek-reasoner",
                )

            self.assertEqual((cnt_g, cnt_d), (2, 2))
            self.assertIn("<i>Olá, aula de hoje!</i>", out_gpt)
            self.assertIn("{\\an8}Equilíbrio é essencial.", out_gpt)
            self.assertEqual(captured[0][0], st_mod.OPENAI_BASE_URL)
            self.assertIn("Coreano", captured[0][1]["messages"][0]["content"])
            self.assertIn("Português Brasileiro", captured[0][1]["messages"][0]["content"])
            self.assertEqual(
                json.loads(captured[0][1]["messages"][1]["content"]),
                ["<i>안녕하세요!</i>", "{\\an8}균형이 중요합니다."],
            )

            self.assertEqual(captured[1][0], st_mod.DEEPSEEK_BASE_URL)
            self.assertIn("Japonês", captured[1][1]["messages"][0]["content"])
            self.assertIn("Espanhol", captured[1][1]["messages"][0]["content"])
            self.assertNotIn("temperature", captured[1][1])

            # Missing API key returns clear Portuguese error via test-translator endpoint
            res_missing = client.post(
                "/api/admin/subtitles/test-translator",
                json={"provider": "openai_gpt", "source_lang": "ko", "target_lang": "pt"},
                headers=headers,
            ).get_json()
            # Saved key is used -> mocked urlopen succeeds!
            with patch.object(st_mod, "urlopen", side_effect=fake_urlopen):
                res_ok = client.post(
                    "/api/admin/subtitles/test-translator",
                    json={"provider": "deepseek", "source_lang": "en", "target_lang": "fr"},
                    headers=headers,
                ).get_json()
            self.assertTrue(res_ok["ok"])
            self.assertFalse(res_missing["ok"])

            # Clear keys works cleanly
            clr = client.patch(
                "/api/admin/subtitles/settings",
                json={"clear_openai_api_key": True, "clear_deepseek_api_key": True},
                headers=headers,
            ).get_json()["settings"]
            self.assertFalse(clr["openai_api_key_set"])
            self.assertFalse(clr["deepseek_api_key_set"])

            with closing(sqlite3.connect(data / "biblioteca.sqlite")) as db:
                self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])



class McpEqualizationFlow(unittest.TestCase):
    def test_mcp_streamable_http_dynamic_all_courses_and_test_endpoint(self):
        import threading
        import httpx
        from werkzeug.serving import make_server
        from mcp.client.streamable_http import streamable_http_client
        import app_state
        import catalog
        import services
        import uploads
        import api as api_mod
        from app import app

        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as temporary:
            root = Path(temporary)
            data = root / "data"
            data.mkdir(parents=True, exist_ok=True)
            media = data / "arquivos"
            media.mkdir(exist_ok=True)
            os.environ["ATELIER_DATA"] = str(data)
            for mod in (app_state, services, uploads, api_mod):
                if hasattr(mod, "DATA"):
                    mod.DATA = data
                if hasattr(mod, "MEDIA"):
                    mod.MEDIA = media
            with app.app_context():
                app_state.db().executescript(app_state.SCHEMA)
                catalog.migrate(app_state.db())
            app.testing = True
            client = app.test_client()

            sess = client.get("/api/auth/session").get_json()
            headers = {"X-CSRF-Token": sess["csrf"]}
            login = client.post(
                "/api/auth/login",
                json={"name": "Root", "password": "fixture-123"},
                headers=headers,
            )
            self.assertEqual(login.status_code, 200)
            headers = {"X-CSRF-Token": login.get_json()["csrf"]}

            # Create formation + trail + first course + lesson
            f_res = client.post(
                "/api/admin/formations",
                data={"title": "Formação Vibe Coding", "category": "formacao"},
                headers=headers,
            )
            fid = f_res.get_json()["id"]
            t_res = client.post(
                "/api/admin/trails",
                json={"formation_id": fid, "title": "Base"},
                headers=headers,
            )
            tid = t_res.get_json()["id"]
            c1 = client.post(
                "/api/admin/courses",
                json={"title": "Lovable Iniciantes", "trail_id": tid, "copilot": "Use React 19"},
                headers=headers,
            ).get_json()["id"]
            l1 = client.post(
                f"/api/admin/courses/{c1}/lessons",
                data={"title": "O que vamos desenvolver", "transcript": "00:00:01,000 --> 00:00:04,000\nClone da plataforma ibe.IA"},
                headers=headers,
            ).get_json()["id"]

            # Create dynamic all_courses=True connection (no explicit course_ids needed)
            prof = client.post(
                "/api/student/profile",
                json={"all_courses": True},
                headers=headers,
            )
            self.assertEqual(prof.status_code, 200)
            prof_json = prof.get_json()
            token = prof_json["token"]
            self.assertTrue(token)
            self.assertIn("/mcp", prof_json["mcp_meta"]["http_url"])
            self.assertIsNotNone(prof_json["http_config"])
            self.assertTrue(prof_json["connections"][0]["all_courses"])
            conn_id = prof_json["connections"][0]["id"]

            # Add a SECOND course AFTER creating the all_courses connection -> should appear dynamically!
            c2 = client.post(
                "/api/admin/courses",
                json={"title": "Curso Futuro Dinâmico", "trail_id": tid},
                headers=headers,
            ).get_json()["id"]

            # Test UI verification endpoint
            test_res = client.post(
                "/api/student/profile/test-mcp",
                json={"connection_id": conn_id},
                headers=headers,
            )
            self.assertEqual(test_res.status_code, 200)
            test_json = test_res.get_json()
            self.assertTrue(test_json["ok"])
            self.assertEqual(test_json["tools_count"], 9)
            self.assertGreaterEqual(test_json["courses_count"], 2)

            # Browser GET /mcp renders info HTML page; JSON GET returns endpoint descriptor
            html_get = client.get("/mcp", headers={"Accept": "text/html"})
            self.assertEqual(html_get.status_code, 200)
            self.assertIn("text/html", html_get.mimetype)
            self.assertIn("Conector do Ateliê", html_get.get_data(as_text=True))
            json_get = client.get("/mcp", headers={"Accept": "application/json"})
            self.assertEqual(json_get.status_code, 200)
            self.assertEqual(json_get.get_json()["transport"], "streamable-http")

            # Unauthenticated POST /mcp must fail with 401
            unauth = client.post(
                "/mcp",
                json={"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}},
            )
            self.assertEqual(unauth.status_code, 401)

            # Real Streamable HTTP MCP client verification against live local Flask server
            server = make_server("127.0.0.1", 0, app)
            srv_port = server.server_port
            srv_thread = threading.Thread(target=server.serve_forever, daemon=True)
            srv_thread.start()
            try:
                async def verify_http_mcp():
                    http_client = httpx.AsyncClient(headers={"Authorization": f"Bearer {token}"})
                    async with http_client:
                        async with streamable_http_client(
                            f"http://127.0.0.1:{srv_port}/mcp",
                            http_client=http_client,
                        ) as (read_stream, write_stream, _):
                            async with ClientSession(read_stream, write_stream) as session:
                                await session.initialize()
                                tools = await session.list_tools()
                                self.assertIn("listar_cursos", [t.name for t in tools.tools])
                                self.assertIn("obter_copiloto", [t.name for t in tools.tools])
                                cursos = await session.call_tool("listar_cursos", {})
                                self.assertFalse(cursos.isError)
                                cursos_txt = str(cursos)
                                self.assertIn("Lovable Iniciantes", cursos_txt)
                                self.assertIn("Curso Futuro Dinâmico", cursos_txt)

                                busca = await session.call_tool("buscar_conteudo", {"pergunta": "ibe.IA"})
                                self.assertFalse(busca.isError)
                                self.assertIn("O que vamos desenvolver", str(busca))

                                aula = await session.call_tool("ler_aula", {"aula": l1})
                                self.assertFalse(aula.isError)
                                self.assertIn("Use React 19", str(aula))

                asyncio.run(verify_http_mcp())
            finally:
                server.shutdown()
                server.server_close()

            # Revoke connection -> HTTP /mcp rejects with 401
            self.assertEqual(
                client.post(
                    "/api/student/profile",
                    json={"action": "revoke", "id": conn_id},
                    headers=headers,
                ).status_code,
                200,
            )
            revoked_http = client.post(
                "/mcp",
                json={"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
                headers={"Authorization": f"Bearer {token}"},
            )
            self.assertEqual(revoked_http.status_code, 401)

            with closing(sqlite3.connect(data / "biblioteca.sqlite")) as db:
                self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])


class ExplorerHierarchyFlow(unittest.TestCase):
    def _make_sample_video_bytes(self, root: Path) -> bytes:
        frame = Image.new("RGB", (64, 36), "navy")
        sample = root / "_sample_explorer.mp4"
        with av.open(str(sample), "w") as output:
            stream = output.add_stream("mpeg4", rate=24)
            stream.width, stream.height, stream.pix_fmt = 64, 36, "yuv420p"
            output.mux(stream.encode(av.VideoFrame.from_image(frame)))
            output.mux(stream.encode(None))
        return sample.read_bytes()

    def test_unlimited_outer_inner_folders_physical_sync_and_restore(self):
        helper = FilesystemTruthFlow()
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            data = root / "data"
            data.mkdir()
            acervo = root / "MeuAcervo"
            _app, client, headers = helper._boot_client(data)
            self.assertEqual(
                client.patch("/api/admin/backup/settings", json={"acervo_root": str(acervo)}, headers=headers).status_code,
                200,
            )

            fid = client.post(
                "/api/admin/formations",
                json={"title": "Especialização em Marketing para SaaS", "category": "especializacao"},
                headers=headers,
            ).get_json()["id"]
            tid = client.post(
                "/api/admin/trails",
                json={"formation_id": fid, "title": "Geral"},
                headers=headers,
            ).get_json()["id"]
            cid = client.post(
                "/api/admin/courses",
                json={"title": "Comece por aqui", "trail_id": tid},
                headers=headers,
            ).get_json()["id"]

            # Create 3 outer modules ("Módulo 1", "Módulo 2", "Módulo 3")
            mod_ids = []
            for idx in range(1, 4):
                r = client.post(
                    "/api/admin/modules",
                    json={"course_id": cid, "title": f"Módulo {idx}"},
                    headers=headers,
                )
                self.assertEqual(r.status_code, 201)
                mod_ids.append(r.get_json()["id"])

            detail1 = client.get(f"/api/admin/courses/{cid}", headers=headers).get_json()
            c_dir = Path(detail1["course"]["source_folder"])
            self.assertTrue((c_dir / "01 - Módulo 1").is_dir())
            self.assertTrue((c_dir / "02 - Módulo 2").is_dir())
            self.assertTrue((c_dir / "03 - Módulo 3").is_dir())

            # Create 5 internal modules in batch (including nested subfolder!) inside Módulo 1 -> NO 2-folder limit!
            batch_topics = [
                "Boas Vindas",
                "Fundamentos SaaS",
                "Estratégia / Tráfego Pago",
                "Conversão",
                "Escala Global",
            ]
            t_res = client.post(
                f"/api/admin/modules/{mod_ids[0]}/topics",
                json={"action": "add", "titles": batch_topics},
                headers=headers,
            )
            self.assertEqual(t_res.status_code, 201)
            self.assertEqual(len(t_res.get_json()["topics"]), 5)

            m1_dir = c_dir / "01 - Módulo 1"
            self.assertTrue((m1_dir / "01 - Boas Vindas").is_dir())
            self.assertTrue((m1_dir / "02 - Fundamentos SaaS").is_dir())
            self.assertTrue((m1_dir / "03 - Estratégia" / "01 - Tráfego Pago").is_dir())
            self.assertTrue((m1_dir / "04 - Conversão").is_dir())
            self.assertTrue((m1_dir / "05 - Escala Global").is_dir())

            # Upload lesson inside "Boas Vindas" with .srt & .pdf, then move across inner modules and across outer modules!
            vid_bytes = self._make_sample_video_bytes(root)
            l_res = client.post(
                f"/api/admin/courses/{cid}/lessons",
                data={
                    "title": "Aula Inicial",
                    "module_id": str(mod_ids[0]),
                    "topic": "Boas Vindas",
                    "video": (io.BytesIO(vid_bytes), "inicial.mp4"),
                    "assets": (io.BytesIO(b"PDF-OK"), "Guia.pdf"),
                },
                headers=headers,
            )
            self.assertEqual(l_res.status_code, 201)
            lid = l_res.get_json()["id"]
            self.assertTrue((m1_dir / "01 - Boas Vindas" / "01 - Aula Inicial.mp4").is_file())
            self.assertTrue(
                any(p.name.endswith("Guia.pdf") for p in (m1_dir / "01 - Boas Vindas").iterdir())
            )

            # Move lesson into nested subfolder "Estratégia / Tráfego Pago"
            mv1 = client.patch(
                f"/api/admin/lessons/{lid}/topic",
                json={"topic": "Estratégia / Tráfego Pago"},
                headers=headers,
            )
            self.assertEqual(mv1.status_code, 200)
            self.assertFalse((m1_dir / "01 - Boas Vindas" / "01 - Aula Inicial.mp4").exists())
            self.assertTrue((m1_dir / "03 - Estratégia" / "01 - Tráfego Pago" / "01 - Aula Inicial.mp4").is_file())
            self.assertTrue(
                any(p.name.endswith("Guia.pdf") for p in (m1_dir / "03 - Estratégia" / "01 - Tráfego Pago").iterdir())
            )

            # Reorder inner topics -> Explorer folders rename cleanly!
            reord_t = [
                "Escala Global",
                "Boas Vindas",
                "Estratégia / Tráfego Pago",
                "Fundamentos SaaS",
                "Conversão",
            ]
            self.assertEqual(
                client.post(
                    f"/api/admin/modules/{mod_ids[0]}/topics",
                    json={"action": "reorder", "topics": reord_t},
                    headers=headers,
                ).status_code,
                200,
            )
            self.assertTrue((m1_dir / "01 - Escala Global").is_dir())
            self.assertTrue((m1_dir / "02 - Boas Vindas").is_dir())
            self.assertTrue((m1_dir / "03 - Estratégia" / "01 - Tráfego Pago" / "01 - Aula Inicial.mp4").is_file())

            # Rename inner topic physically
            self.assertEqual(
                client.post(
                    f"/api/admin/modules/{mod_ids[0]}/rename-topic",
                    json={"old_topic": "Boas Vindas", "new_topic": "Start Aqui"},
                    headers=headers,
                ).status_code,
                200,
            )
            self.assertTrue((m1_dir / "02 - Start Aqui").is_dir())
            self.assertFalse((m1_dir / "02 - Boas Vindas").exists())

            # Move lesson across outer modules (to Módulo 2 / Onboarding)!
            mv2 = client.patch(
                f"/api/admin/lessons/{lid}/topic",
                json={"module_id": mod_ids[1], "topic": "Onboarding"},
                headers=headers,
            )
            self.assertEqual(mv2.status_code, 200)
            self.assertTrue((c_dir / "02 - Módulo 2" / "01 - Onboarding" / "01 - Aula Inicial.mp4").is_file())

            # Reorder outer modules -> Módulo 2 first
            self.assertEqual(
                client.post(
                    "/api/admin/modules/reorder",
                    json={"ordered_ids": [mod_ids[1], mod_ids[0], mod_ids[2]]},
                    headers=headers,
                ).status_code,
                200,
            )
            self.assertTrue((c_dir / "01 - Módulo 2" / "01 - Onboarding" / "01 - Aula Inicial.mp4").is_file())
            self.assertTrue((c_dir / "02 - Módulo 1").is_dir())
            self.assertTrue((c_dir / "03 - Módulo 3").is_dir())

            # Copy entire Acervo and restore on fresh empty DB -> exact outer & inner structure preserved!
            backup_copy = root / "AcervoBackup"
            shutil.copytree(acervo, backup_copy)
            data2 = root / "data2"
            data2.mkdir()
            _app2, client2, headers2 = helper._boot_client(data2)
            rst = client2.post(
                "/api/admin/courses/import-folder",
                json={"folder": str(backup_copy), "scope": "auto"},
                headers=headers2,
            )
            self.assertEqual(rst.status_code, 201)
            cat2 = client2.get("/api/admin/catalog", headers=headers2).get_json()
            c2_id = next(c["id"] for c in cat2["courses"] if c["title"] == "Comece por aqui")
            c2_det = client2.get(f"/api/admin/courses/{c2_id}", headers=headers2).get_json()
            self.assertGreaterEqual(len(c2_det["lessons"]), 1)
            restored_l = next(l for l in c2_det["lessons"] if l["title"] == "Aula Inicial")
            self.assertEqual(restored_l["topic"], "Onboarding")
            self.assertIn("Módulo 2", restored_l["module_title"])

    def test_long_path_internal_module_video_auto_title_and_empty_trash(self):
        helper = FilesystemTruthFlow()
        tmp_dir = Path(tempfile.mkdtemp())
        try:
            root = tmp_dir
            data = root / "data"
            data.mkdir()
            acervo = root / "AcervoSuperProfundoComNomeLongo"
            _app, client, headers = helper._boot_client(data)
            self.assertEqual(
                client.patch("/api/admin/backup/settings", json={"acervo_root": str(acervo)}, headers=headers).status_code,
                200,
            )

            fid = client.post(
                "/api/admin/formations",
                json={"title": "Especialização Completa em Marketing Digital para SaaS B2B"},
                headers=headers,
            ).get_json()["id"]
            tid = client.post(
                "/api/admin/trails",
                json={"formation_id": fid, "title": "Trilha Principal de Marketing e Vendas SaaS"},
                headers=headers,
            ).get_json()["id"]
            cid = client.post(
                "/api/admin/courses",
                json={"title": "Pilares Estratégicos e Primeiros Passos no Mercado Global", "trail_id": tid},
                headers=headers,
            ).get_json()["id"]
            mod_id = client.post(
                "/api/admin/modules",
                json={"course_id": cid, "title": "Módulo 1 Fundamentos Avançados"},
                headers=headers,
            ).get_json()["id"]

            vid_bytes = self._make_sample_video_bytes(root)
            long_video_filename = "03 - Como Vender Qualquer Coisa na Internet Usando Audiências Personas e Funis.mp4"

            # 1. Empty title -> derived automatically from video filename, inside nested internal module (>260 chars on Windows!)
            up_res = client.post(
                f"/api/admin/courses/{cid}/lessons",
                data={
                    "title": "",
                    "module_id": str(mod_id),
                    "topic": "Personas e Audiência / Segmentação Avançada",
                    "video": (io.BytesIO(vid_bytes), long_video_filename),
                },
                headers=headers,
            )
            self.assertEqual(up_res.status_code, 201)
            lid = up_res.get_json()["id"]

            det = client.get(f"/api/admin/courses/{cid}", headers=headers).get_json()
            lesson_obj = next(l for l in det["lessons"] if l["id"] == lid)
            self.assertEqual(
                lesson_obj["title"],
                "Como Vender Qualquer Coisa na Internet Usando Audiências Personas e Funis",
            )
            self.assertTrue(lesson_obj["has_video"])
            self.assertTrue(lesson_obj["video_exists"])

            # Verify video streams HTTP 200 even if Windows path >= 260 chars!
            stream_res = client.get(f"/arquivo/video/{lid}")
            self.assertEqual(stream_res.status_code, 200)
            self.assertEqual(stream_res.data, vid_bytes)
            stream_res.close()

            # 2. Batch upload queue also accepts empty title and derives clean name
            tok = str(uuid4())
            q_res = client.post(
                f"/api/admin/courses/{cid}/upload-queue",
                data={
                    "token": tok,
                    "title": "",
                    "destination": f"id:{mod_id}",
                    "topic": "Personas e Audiência",
                    "video": (io.BytesIO(vid_bytes), "04 - Aula Via Fila Automática.mp4"),
                },
                headers=headers,
            )
            self.assertEqual(q_res.status_code, 201)
            q_lid = q_res.get_json()["lesson"]
            det2 = client.get(f"/api/admin/courses/{cid}", headers=headers).get_json()
            q_obj = next(l for l in det2["lessons"] if l["id"] == q_lid)
            self.assertEqual(q_obj["title"], "Aula Via Fila Automática")
            self.assertTrue(q_obj["video_exists"])

            # 3. Delete lesson -> moves to _Lixeira -> Shift+Del Empty Trash permanently deletes files!
            self.assertEqual(client.delete(f"/api/admin/lessons/{lid}", headers=headers).status_code, 200)
            trash1 = client.get("/api/admin/backup/trash", headers=headers).get_json()
            self.assertGreaterEqual(trash1["item_count"], 1)
            self.assertGreater(trash1["total_bytes"], 0)

            emp = client.post("/api/admin/backup/trash/empty", json={}, headers=headers)
            self.assertEqual(emp.status_code, 200)
            emp_json = emp.get_json()
            self.assertGreaterEqual(emp_json["deleted_items"], 1)
            self.assertGreater(emp_json["freed_bytes"], 0)
            self.assertEqual(emp_json["trash"]["item_count"], 0)
            self.assertEqual(emp_json["trash"]["total_bytes"], 0)
        finally:
            import fs_sync

            shutil.rmtree(fs_sync.win_long_path(tmp_dir), ignore_errors=True)

    def test_lesson_rich_description_subtitle_and_quiz_tasks_roundtrip(self):
        helper = FilesystemTruthFlow()
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            data = root / "data"
            data.mkdir()
            acervo = root / "AcervoMarketing"
            _app, client, headers = helper._boot_client(data)
            self.assertEqual(
                client.patch("/api/admin/backup/settings", json={"acervo_root": str(acervo)}, headers=headers).status_code,
                200,
            )

            fid = client.post(
                "/api/admin/formations",
                json={"title": "Especialização em Marketing para SaaS", "category": "especializacao"},
                headers=headers,
            ).get_json()["id"]
            tid = client.post(
                "/api/admin/trails",
                json={"formation_id": fid, "title": "Geral"},
                headers=headers,
            ).get_json()["id"]
            cid = client.post(
                "/api/admin/courses",
                json={"title": "Pilares e primeiros passos", "trail_id": tid},
                headers=headers,
            ).get_json()["id"]
            mod_id = client.post(
                "/api/admin/modules",
                json={"course_id": cid, "title": "Personas e Audiência"},
                headers=headers,
            ).get_json()["id"]

            vid_bytes = self._make_sample_video_bytes(root)
            desc_md = (
                "Você com certeza já ouviu falar de Audiência, Personas, Funis de vendas.\n\n"
                "Link Mapa Mental: [clique aqui](https://miro.com/app/board/uXjVKl9M9_Q=/)"
            )
            tasks_spec = [
                {
                    "id": "q1",
                    "title": "O que é um funil no marketing?",
                    "subtitle": "O que é um funil no marketing?",
                    "kind": "quiz",
                    "options": [
                        "É a representação da audiência com diferentes níveis de consciência.",
                        "É um tipo de software.",
                    ],
                    "correct_index": 0,
                    "xp": 20,
                },
                {
                    "id": "c1",
                    "title": "Abrir o Mapa Mental",
                    "subtitle": "Revise o link na descrição",
                    "kind": "check",
                    "options": [],
                    "correct_index": None,
                    "xp": 20,
                },
            ]

            up = client.post(
                f"/api/admin/courses/{cid}/lessons",
                data={
                    "title": "Como vender qualquer coisa na internet",
                    "subtitle": "Entenda como identificar audiências e personas.",
                    "description": desc_md,
                    "module_id": str(mod_id),
                    "topic": "Personas e Audiência",
                    "tasks_items": json.dumps(tasks_spec),
                    "video": (io.BytesIO(vid_bytes), "vender.mp4"),
                },
                headers=headers,
            )
            self.assertEqual(up.status_code, 201)
            lid = up.get_json()["id"]

            st = client.get(f"/api/student/lessons/{lid}").get_json()
            self.assertEqual(st["lesson"]["subtitle"], "Entenda como identificar audiências e personas.")
            self.assertIn("[clique aqui](https://miro.com/app/board/uXjVKl9M9_Q=/)", st["lesson"]["description"])
            self.assertEqual(len(st["lesson"]["tasks_items"]), 2)
            self.assertEqual(st["lesson"]["tasks_items"][0]["xp"], 20)
            self.assertEqual(len(st["lesson"]["tasks_items"][0]["options"]), 2)

            # Submit quiz answer -> marks done + stores option + grants +20 XP
            ans = client.post(
                f"/api/student/lessons/{lid}/study",
                json={"action": "task_answer", "task_index": 0, "option_index": 0},
                headers=headers,
            )
            self.assertEqual(ans.status_code, 200)
            ans_json = ans.get_json()
            self.assertIn("0", ans_json["tasks"])
            self.assertEqual(ans_json["task_answers"].get("0"), 0)
            self.assertEqual(ans_json["stats"]["xp"], 20)

            # Toggle second task -> +20 XP total = 40 XP; uncheck index 0 -> back to 20 XP
            t2 = client.post(
                f"/api/student/lessons/{lid}/study",
                json={"action": "tasks", "tasks": ["0", "1"]},
                headers=headers,
            ).get_json()
            self.assertEqual(t2["stats"]["xp"], 40)

            t_uncheck = client.post(
                f"/api/student/lessons/{lid}/study",
                json={"action": "tasks", "tasks": ["1"]},
                headers=headers,
            ).get_json()
            self.assertEqual(t_uncheck["stats"]["xp"], 20)

            # Manifest backup -> restore on fresh empty DB -> subtitle, description links, quiz options & task_answers survive!
            backup_copy = root / "AcervoBackup"
            shutil.copytree(acervo, backup_copy)
            data2 = root / "data2"
            data2.mkdir()
            _app2, client2, headers2 = helper._boot_client(data2)
            rst = client2.post(
                "/api/admin/courses/import-folder",
                json={"folder": str(backup_copy), "scope": "auto"},
                headers=headers2,
            )
            self.assertEqual(rst.status_code, 201)
            cat2 = client2.get("/api/admin/catalog", headers=headers2).get_json()
            c2_id = next(c["id"] for c in cat2["courses"] if c["title"] == "Pilares e primeiros passos")
            l2_id = client2.get(f"/api/admin/courses/{c2_id}", headers=headers2).get_json()["lessons"][0]["id"]
            st2 = client2.get(f"/api/student/lessons/{l2_id}").get_json()
            self.assertEqual(st2["lesson"]["subtitle"], "Entenda como identificar audiências e personas.")
            self.assertIn("uXjVKl9M9_Q=/", st2["lesson"]["description"])
            self.assertEqual(len(st2["lesson"]["tasks_items"][0]["options"]), 2)

    def test_folder_import_internal_sessions_target_topic_and_long_paths(self):
        from uploads import win_long_path

        helper = FilesystemTruthFlow()
        tmp_dir = Path(tempfile.mkdtemp())
        try:
            root = tmp_dir
            data = root / "data"
            data.mkdir()
            _app, client, headers = helper._boot_client(data)

            fid = client.post(
                "/api/admin/formations",
                json={"title": "Formação Teste", "category": "formacao"},
                headers=headers,
            ).get_json()["id"]
            tid = client.post(
                "/api/admin/trails",
                json={"formation_id": fid, "title": "Geral"},
                headers=headers,
            ).get_json()["id"]
            vid_bytes = self._make_sample_video_bytes(root)

            # 1. Course folder with duplicate filenames ("01 - Intro.mp4") across two internal sessions
            course_src = root / "Curso Sessoes Internas"
            (course_src / "01 - Comece por aqui").mkdir(parents=True)
            (course_src / "02 - Fundamentos").mkdir(parents=True)
            (course_src / "01 - Comece por aqui" / "01 - Intro.mp4").write_bytes(vid_bytes)
            (course_src / "02 - Fundamentos" / "01 - Intro.mp4").write_bytes(vid_bytes)

            scan_res = client.post(
                "/api/admin/courses/scan-folder",
                json={"folder": str(course_src), "nested_mode": "internal", "session_title": "Aulas"},
                headers=headers,
            )
            self.assertEqual(scan_res.status_code, 200)
            scanned_items = scan_res.get_json()["items"]
            self.assertEqual(len(scanned_items), 2)
            self.assertEqual([it["topic"] for it in scanned_items], ["Comece por aqui", "Fundamentos"])

            # Import passing both `items` and `folder` -> keeps source_folder + preserves both Intro lessons
            imp_res = client.post(
                "/api/admin/courses/import-folder",
                json={
                    "folder": str(course_src),
                    "title": "Curso Sessoes Internas",
                    "trail_id": tid,
                    "nested_mode": "internal",
                    "session_title": "Aulas",
                    "items": scanned_items,
                },
                headers=headers,
            )
            self.assertEqual(imp_res.status_code, 201)
            cid = imp_res.get_json()["course_id"]

            # Re-import same folder -> idempotent (still 2 lessons, does NOT collide across internal topics!)
            reimp_res = client.post(
                "/api/admin/courses/import-folder",
                json={
                    "folder": str(course_src),
                    "title": "Curso Sessoes Internas",
                    "trail_id": tid,
                    "nested_mode": "internal",
                    "session_title": "Aulas",
                },
                headers=headers,
            )
            self.assertEqual(reimp_res.status_code, 201)
            det = client.get(f"/api/admin/courses/{cid}", headers=headers).get_json()
            self.assertEqual(len(det["lessons"]), 2)
            self.assertTrue(bool(det["course"]["source_folder"]))
            mod_id = det["modules"][0]["id"]

            # 2. Import folder into an existing module + explicit target_topic (nested >260 chars long path!)
            long_base = root / ("SegmentoMuitoLongoParaTestarCaminhoWindows_" * 3) / ("SubNivelExtraLongo_" * 3)
            flat_folder = long_base / "03 - Extras"
            (flat_folder / "Subparte").mkdir(parents=True, exist_ok=True)
            v1 = flat_folder / "01 - Guia Extra.mp4"
            v2 = flat_folder / "Subparte" / "02 - Aprofundamento.mp4"
            with open(win_long_path(v1), "wb") as f:
                f.write(vid_bytes)
            with open(win_long_path(v2), "wb") as f:
                f.write(vid_bytes)

            self.assertGreater(len(str(v2)), 260)

            scan_target = client.post(
                "/api/admin/courses/scan-folder",
                json={
                    "folder": str(flat_folder),
                    "nested_mode": "internal",
                    "session_title": "Aulas",
                    "target_topic": "Comece por aqui",
                },
                headers=headers,
            )
            self.assertEqual(scan_target.status_code, 200)
            target_items = scan_target.get_json()["items"]
            self.assertEqual(
                [it["topic"] for it in target_items],
                ["Comece por aqui", "Comece por aqui / Subparte"],
            )

            imp_topic = client.post(
                "/api/admin/courses/import-folder",
                json={
                    "course_id": cid,
                    "target_module_id": mod_id,
                    "target_topic": "Comece por aqui",
                    "folder": str(flat_folder),
                },
                headers=headers,
            )
            self.assertEqual(imp_topic.status_code, 201)
            self.assertEqual(imp_topic.get_json()["imported"], 2)

            det_after = client.get(f"/api/admin/courses/{cid}", headers=headers).get_json()
            self.assertEqual(len(det_after["lessons"]), 4)
            topics_after = [l["topic"] for l in det_after["lessons"]]
            self.assertIn("Comece por aqui", topics_after)
            self.assertIn("Comece por aqui / Subparte", topics_after)
            self.assertTrue(all(l["video_exists"] for l in det_after["lessons"]))
        finally:
            shutil.rmtree(win_long_path(tmp_dir), ignore_errors=True)






