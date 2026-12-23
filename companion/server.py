#!/usr/bin/env python3
"""Local-only xflushx companion prototype, standard library + SQLite."""
import argparse
import hmac
import json
import os
import re
import sqlite3
import time
from http.server import HTTPServer, BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
LIMIT = 512 * 1024
ASSETS = {
    "/": (ROOT / "index.html", "text/html; charset=utf-8"),
    "/app.js": (ROOT / "app.js", "text/javascript; charset=utf-8"),
    "/style.css": (ROOT / "style.css", "text/css; charset=utf-8"),
    "/activity-share-model.js": (ROOT.parent / "extension/activity-share-model.js", "text/javascript; charset=utf-8"),
    "/activity-share-render.js": (ROOT.parent / "extension/activity-share-render.js", "text/javascript; charset=utf-8"),
}

def canonical_url(value):
    if not isinstance(value, str) or len(value) > 2048:
        raise ValueError("Enter an X profile or post URL.")
    u = urlsplit(value.strip())
    if u.scheme != "https" or u.netloc.lower() not in ("x.com", "www.x.com", "twitter.com", "www.twitter.com"):
        raise ValueError("Only HTTPS X/Twitter URLs are accepted.")
    path = u.path.rstrip("/")
    if re.fullmatch(r"/(?:[A-Za-z0-9_]{1,15}/status|i/web/status)/[0-9]{1,25}", path):
        return "https://x.com/i/web/status/" + path.split("/")[-1], "post"
    if re.fullmatch(r"/[A-Za-z0-9_]{1,15}", path) and path[1:].lower() not in {"home","explore","search","i","settings","messages","notifications","compose","login","logout","intent","share","tos","privacy"}:
        return "https://x.com/" + path[1:].lower(), "profile"
    raise ValueError("Enter a profile or individual post URL.")

def num(n):
    if type(n) is not int or not 0 <= n <= 10**15:
        raise ValueError("Invalid count or timestamp.")
    return n

def label(s):
    if not isinstance(s, str) or not 1 <= len(s) <= 200:
        raise ValueError("Invalid label.")
    return s

def clean_rows(rows):
    if not isinstance(rows, list) or len(rows) > 500:
        raise ValueError("Invalid location totals.")
    return [{"label": label(r["label"]), "count": num(r["count"])} for r in rows]

def clean_snapshot(d):
    if d["schema"] != 1 or type(d["schema"]) is not int:
        raise ValueError("Unsupported snapshot schema.")
    stats, share, rules = d["dashboard"], d["share"], d["rules"]
    if not isinstance(rules["labels"], list) or len(rules["labels"]) > 500:
        raise ValueError("Invalid rules.")
    if type(rules["enabled"]) is not bool or type(rules["matchConnectedVia"]) is not bool or rules["missingLocationAction"] not in ("allow","mute"):
        raise ValueError("Invalid rule settings.")
    if not isinstance(d["version"], str) or not re.fullmatch(r"[0-9.]{1,30}", d["version"]):
        raise ValueError("Invalid extension version.")
    counts = {k: num(stats[k]) for k in ("total","verified","cacheTotal","pending","exceptions")}
    counts["countries"] = clean_rows(stats["countries"])
    counts["regions"] = clean_rows(stats["regions"])
    investigation = {k:num(share["investigated"][k]) for k in ("total","muted","notMuted","pending","failed","resolved")}
    for k in ("muted","notMuted"):
        investigation[k+"Percent"] = 100*investigation[k]/investigation["resolved"] if investigation["resolved"] else 0
    return {"schema":1,"version":d["version"],"capturedAt":num(d["capturedAt"]),
            "dashboard":counts,"rules":{"enabled":rules["enabled"],"matchConnectedVia":rules["matchConnectedVia"],
            "missingLocationAction":rules["missingLocationAction"],"labels":[label(s) for s in rules["labels"]]},
            "share":{"total":num(share["total"]),"allTimeTotal":num(share["allTimeTotal"]),
            "investigated":investigation,"locations":clean_rows(share["locations"]),
            "allTimeLocations":clean_rows(share["allTimeLocations"])}}

def initialize(db):
    db.execute("CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL, received INTEGER NOT NULL)")
    db.execute("CREATE TABLE IF NOT EXISTS inbox (id INTEGER PRIMARY KEY, url TEXT UNIQUE NOT NULL, kind TEXT NOT NULL, submitted INTEGER NOT NULL, reviewed INTEGER)")
    db.commit()

class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(8)
    def log_message(self, *_):
        pass
    def send_data(self, status, content, mime="application/json; charset=utf-8"):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' blob: data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(content)
    def reply(self, status, value):
        self.send_data(status,json.dumps(value,ensure_ascii=False).encode())
    def authorized(self):
        supplied=self.headers.get("Authorization","").encode()
        if not hmac.compare_digest(supplied, b"Bearer "+self.server.token):
            self.reply(401,{"error":"Authentication required."})
            return False
        return True
    def read_json(self):
        length=int(self.headers.get("Content-Length","0"))
        if not 0 < length <= LIMIT or self.headers.get_content_type()!="application/json":
            raise ValueError("Expected bounded JSON request.")
        return json.loads(self.rfile.read(length))
    def do_GET(self):
        if self.path in ASSETS:
            path,mime=ASSETS[self.path]
            self.send_data(200,path.read_bytes(),mime)
            return
        if not self.authorized(): return
        if self.path=="/api/status":
            row=self.server.db.execute("SELECT body, received FROM snapshot WHERE id=1").fetchone()
            inbox=self.server.db.execute("SELECT id,url,kind,submitted,reviewed FROM inbox ORDER BY reviewed IS NOT NULL, submitted DESC LIMIT 200").fetchall()
            self.reply(200,{"snapshot":json.loads(row[0]) if row else None,"receivedAt":row[1] if row else None,
                            "inbox":[dict(zip(("id","url","kind","submitted","reviewed"),i)) for i in inbox]})
        else: self.reply(404,{"error":"Not found."})
    def do_POST(self):
        if not self.authorized(): return
        try:
            d=self.read_json()
            db=self.server.db
            now=int(time.time()*1000)
            if self.path=="/api/snapshot":
                snapshot=clean_snapshot(d)
                db.execute("INSERT INTO snapshot VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,received=excluded.received",(json.dumps(snapshot),now))
                db.commit()
                self.reply(200,{"receivedAt":now})
            elif self.path=="/api/inbox":
                url,kind=canonical_url(d["url"])
                if db.execute("SELECT COUNT(*) FROM inbox").fetchone()[0]>=10000 and not db.execute("SELECT 1 FROM inbox WHERE url=?",(url,)).fetchone():
                    self.reply(409,{"error":"Inbox full; remove reviewed items first."});return
                cursor=db.execute("INSERT OR IGNORE INTO inbox(url,kind,submitted) VALUES(?,?,?)",(url,kind,now))
                db.commit()
                self.reply(200,{"added":cursor.rowcount==1,"url":url})
            elif self.path=="/api/review":
                db.execute("UPDATE inbox SET reviewed=? WHERE id=?",(now,num(d["id"])))
                db.commit();self.reply(200,{"ok":True})
            elif self.path=="/api/delete-reviewed":
                db.execute("DELETE FROM inbox WHERE reviewed IS NOT NULL")
                db.commit();self.reply(200,{"ok":True})
            else: self.reply(404,{"error":"Not found."})
        except (ValueError,TypeError,KeyError,AttributeError,OverflowError):
            self.reply(400,{"error":"Invalid request. Check the URL or snapshot schema."})

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--bind",default="127.0.0.1")
    parser.add_argument("--port",default=8765,type=int)
    parser.add_argument("--db",required=True)
    args=parser.parse_args()
    token=os.environ.get("XFLUSHX_TOKEN","")
    if len(token)<32 or not token.isascii():
        parser.error("Set XFLUSHX_TOKEN to a random ASCII secret of at least 32 characters.")
    os.umask(0o077)
    with sqlite3.connect(args.db) as db:
        initialize(db)
        with HTTPServer((args.bind,args.port),Handler) as server:
            server.token=token.encode()
            server.db=db
            print(f"xflushx companion listening on {args.bind}:{args.port}",flush=True)
            server.serve_forever()

if __name__=="__main__":
    main()
