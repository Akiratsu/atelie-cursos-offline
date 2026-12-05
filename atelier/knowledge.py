"""Shared, read-only course context for the web assistant and MCP."""
import os
import re
from pathlib import Path


def lesson_material(db, row):
    assets = []
    for resource in db.execute("SELECT id,title,path FROM resources WHERE lesson=?", (row["id"],)):
        name = resource["title"]
        text = ""
        if Path(name).suffix.lower() in {
            ".txt", ".md", ".markdown", ".csv", ".srt", ".vtt", ".json",
            ".py", ".ts", ".tsx", ".js", ".jsx", ".sql", ".html", ".css", ".yaml", ".yml", ".toml",
        }:
            try:
                with Path(resource["path"]).open(encoding="utf-8-sig", errors="replace") as stream:
                    text = stream.read(20000)
            except OSError:
                pass
        assets.append({"id": resource["id"], "name": name, "text": text})
    return assets


def search(db, rows, question):
    terms = set(re.findall(r"\w{3,}", question.casefold()))
    ranked = []
    for row in rows:
        parts = [row[key] or "" for key in ("transcript","prompt","tasks","visual_text")]
        parts.extend(f"{asset['name']}\n{asset['text']}" for asset in lesson_material(db,row))
        for part in parts:
            for start in range(0,len(part),1200):
                passage = part[start:start+1500]
                score = len(terms & set(re.findall(r"\w{3,}", passage.casefold())))
                if score:
                    stamp = re.search(r"(?:(\d+):)?(\d{2}):(\d{2})[.,](\d+)",passage)
                    seconds = None
                    if stamp:
                        hour, minute, second, fraction = stamp.groups()
                        seconds = int(hour or 0)*3600 + int(minute)*60 + int(second) + float("0."+fraction)
                    ranked.append((score,row["id"],row["title"],passage,seconds))
    port = os.environ.get("ATELIER_PORT","8765")
    return [dict(lesson=id,title=title,text=passage,seconds=seconds,
                 link=f"http://127.0.0.1:{port}/aula/{id}" + (f"?t={seconds}" if seconds is not None else ""))
            for _,id,title,passage,seconds
            in sorted(ranked,key=lambda item:item[0],reverse=True)[:8]]
