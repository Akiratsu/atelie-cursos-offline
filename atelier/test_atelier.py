import asyncio
import io
import json
import os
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
